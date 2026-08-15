const fs = require("fs");
const path = require("path");

const {
  getUnreadPrimaryEmails,
  applyEmailAction,
} = require("./gmail");

const {
  evaluateHardRules,
  determineAction,
} = require("./rules");

const ENDPOINT =
  "http://127.0.0.1:8080/v1/chat/completions";

const MODEL = "qwen";

const SKILL_PATH = path.join(
  __dirname,
  "skills",
  "email-triage.md"
);

const TRIAGE_SKILL =
  fs.readFileSync(
    SKILL_PATH,
    "utf8"
  );

// ----------------------------------------
// CLI FLAGS
// ----------------------------------------

const DRY_RUN =
  process.argv.includes("--dry-run");

const VALID_PRIORITIES = new Set([
  "high",
  "medium",
  "low",
]);

const VALID_CONFIDENCE = new Set([
  "high",
  "medium",
  "low",
]);

const VALID_CATEGORIES = new Set([
  "interview_request",
  "recruiter_outreach",
  "job_alert",
  "financial_alert",
  "security_alert",
  "legal_notice",
  "billing_statement",
  "medical_account_notice",
  "personal_request",
  "account_notice",
  "newsletter",
  "promotion",
  "fundraising",
  "social_notification",
  "unknown",
]);

function isValidClassification(obj) {
  return (
    obj &&
    typeof obj === "object" &&

    VALID_CATEGORIES.has(
      obj.category
    ) &&

    VALID_PRIORITIES.has(
      obj.priority
    ) &&

    typeof obj.action_required ===
      "boolean" &&

    VALID_CONFIDENCE.has(
      obj.confidence
    ) &&

    typeof obj.summary ===
      "string" &&

    typeof obj.reason ===
      "string"
  );
}

function stripCodeFences(text) {
  return text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/, "")
    .replace(/\s*```$/, "")
    .trim();
}

async function callModel(
  emailText
) {
  const controller =
    new AbortController();

  const timeout =
    setTimeout(
      () => controller.abort(),
      180000
    );

  try {
    const response =
      await fetch(
        ENDPOINT,
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          signal:
            controller.signal,

          body: JSON.stringify({
            model: MODEL,

            temperature: 0,

            max_tokens: 160,

            response_format: {
              type: "json_object",

              schema: {
                type: "object",

                properties: {
                  category: {
                    type: "string",

                    enum: [
                      "interview_request",
                      "recruiter_outreach",
                      "job_alert",
                      "financial_alert",
                      "security_alert",
                      "legal_notice",
                      "billing_statement",
                      "medical_account_notice",
                      "personal_request",
                      "account_notice",
                      "newsletter",
                      "promotion",
                      "fundraising",
                      "social_notification",
                      "unknown",
                    ],
                  },

                  priority: {
                    type: "string",

                    enum: [
                      "high",
                      "medium",
                      "low",
                    ],
                  },

                  action_required: {
                    type: "boolean",
                  },

                  confidence: {
                    type: "string",

                    enum: [
                      "high",
                      "medium",
                      "low",
                    ],
                  },

                  summary: {
                    type: "string",
                  },

                  reason: {
                    type: "string",
                  },
                },

                required: [
                  "category",
                  "priority",
                  "action_required",
                  "confidence",
                  "summary",
                  "reason",
                ],

                additionalProperties:
                  false,
              },
            },

            messages: [
              {
                role: "system",

                content: `
${TRIAGE_SKILL}

OUTPUT REQUIREMENTS:

Return exactly one JSON object.

Keep summary under 20 words.

Keep reason under 25 words.

Do not include markdown.

Do not quote the original email.

Do not include any text before or after the JSON.
                `.trim(),
              },

              {
                role: "user",

                content: `
Classify this email:

${emailText}
                `.trim(),
              },
            ],
          }),
        }
      );

    if (!response.ok) {
      throw new Error(
        `Model server returned ${
          response.status
        }: ${await response.text()}`
      );
    }

    const data =
      await response.json();

    return stripCodeFences(
      data.choices[0]
        .message.content
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function classifyWithAI(
  emailText,
  retriesLeft = 1
) {
  const raw =
    await callModel(
      emailText
    );

  let parsed;

  try {
    parsed =
      JSON.parse(raw);
  } catch (error) {
    if (retriesLeft > 0) {
      console.warn(
        "Invalid JSON from model — retrying..."
      );

      return classifyWithAI(
        emailText,
        retriesLeft - 1
      );
    }

    console.error(
      "Invalid model JSON:"
    );

    console.error(raw);

    throw error;
  }

  if (
    !isValidClassification(
      parsed
    )
  ) {
    if (retriesLeft > 0) {
      console.warn(
        "Model JSON did not match schema — retrying..."
      );

      return classifyWithAI(
        emailText,
        retriesLeft - 1
      );
    }

    throw new Error(
      `Invalid classification: ${JSON.stringify(
        parsed
      )}`
    );
  }

  return {
    ...parsed,
    source: "ai",
  };
}

async function classifyEmail(
  email
) {
  const ruleResult =
    evaluateHardRules(email);

  if (ruleResult) {
    return ruleResult;
  }

  return classifyWithAI(
    email.emailForAI
  );
}

function getActionIcon(action) {
  switch (action) {
    case "star":
      return "⭐";

    case "archive":
      return "🗄️";

    default:
      return "📧";
  }
}

async function main() {
  try {
    console.log(
      DRY_RUN
        ? "\n🧪 DRY RUN MODE — Gmail will NOT be modified."
        : "\n🚀 LIVE MODE — processed Gmail messages WILL be modified."
    );

    const {
      gmail,
      emails,
    } =
      await getUnreadPrimaryEmails(
        5
      );

    if (
      emails.length === 0
    ) {
      console.log(
        "\nNo unread Primary emails found."
      );

      return;
    }

    console.log(
      `\nFound ${emails.length} unread Primary email(s).`
    );

    console.log(
      "Running local triage...\n"
    );

    const results = [];

    for (
      let i = 0;
      i < emails.length;
      i++
    ) {
      const email =
        emails[i];

      console.log(
        `========== EMAIL ${
          i + 1
        }/${emails.length} ==========`
      );

      console.log(
        `From: ${email.from}`
      );

      console.log(
        `Subject: ${email.subject}`
      );

      const start =
        Date.now();

      try {
        const classification =
          await classifyEmail(
            email
          );

        const seconds = (
          (Date.now() -
            start) /
          1000
        ).toFixed(1);

        const action =
          determineAction(
            classification
          );

        const result = {
          ...email,
          classification,
          action,
          seconds,
        };

        results.push(result);

        console.log(
          `Source: ${classification.source}`
        );

        console.log(
          `Category: ${classification.category}`
        );

        console.log(
          `Priority: ${classification.priority}`
        );

        console.log(
          `Confidence: ${classification.confidence}`
        );

        console.log(
          `Summary: ${classification.summary}`
        );

        console.log(
          `Reason: ${classification.reason}`
        );

        // ----------------------------------------
        // APPLY GMAIL ACTION
        // ----------------------------------------

        if (DRY_RUN) {
          console.log(
            `Action: WOULD ${action.toUpperCase()} + MARK READ`
          );
        } else {
          await applyEmailAction(
            gmail,
            email.id,
            action
          );

          if (action === "star") {
            console.log(
              "Action: STARRED + MARKED READ"
            );
          } else if (
            action === "archive"
          ) {
            console.log(
              "Action: ARCHIVED + MARKED READ"
            );
          } else {
            console.log(
              "Action: MARKED READ"
            );
          }
        }

        console.log(
          `Time: ${seconds}s`
        );

        console.log("");
      } catch (error) {
        console.error(
          `Failed to classify/process "${email.subject}":`
        );

        if (
          error.name ===
          "AbortError"
        ) {
          console.error(
            "The local AI timed out."
          );
        } else {
          console.error(
            error.message
          );
        }

        results.push({
          ...email,
          error: error.message,
        });

        console.log("");
      }
    }

    console.log(
      "\n========================================"
    );

    console.log(
      "             INBOX SUMMARY"
    );

    console.log(
      "========================================\n"
    );

    const starred =
      results.filter(
        (item) =>
          item.action ===
          "star"
      );

    const archived =
      results.filter(
        (item) =>
          item.action ===
          "archive"
      );

    const untouched =
      results.filter(
        (item) =>
          item.action ===
          "none"
      );

    for (
      const item of results
    ) {
      if (item.error) {
        console.log(
          `❌ ${item.subject}`
        );

        console.log(
          `   Error: ${item.error}`
        );

        console.log("");

        continue;
      }

      const {
        classification,
      } = item;

      const icon =
        getActionIcon(
          item.action
        );

      console.log(
        `${icon} ${classification.priority.toUpperCase()} — ${classification.category}`
      );

      console.log(
        `From: ${item.from}`
      );

      console.log(
        `Subject: ${item.subject}`
      );

      console.log(
        `Summary: ${classification.summary}`
      );

      console.log(
        `Reason: ${classification.reason}`
      );

      console.log(
        `Decision source: ${classification.source}`
      );

      console.log(
        DRY_RUN
          ? `Action: WOULD ${item.action.toUpperCase()} + MARK READ`
          : `Action: ${item.action.toUpperCase()} + MARKED READ`
      );

      console.log(
        `Time: ${item.seconds}s`
      );

      console.log("");
    }

    console.log(
      "----------------------------------------"
    );

    console.log(
      `⭐ ${DRY_RUN ? "Would star" : "Starred"}: ${starred.length}`
    );

    console.log(
      `🗄️ ${DRY_RUN ? "Would archive" : "Archived"}: ${archived.length}`
    );

    console.log(
      `📧 ${DRY_RUN ? "Would leave in inbox" : "Left in inbox"}: ${untouched.length}`
    );

    console.log(
      "----------------------------------------"
    );

    console.log(
      DRY_RUN
        ? "\n🧪 DRY RUN COMPLETE — Gmail was NOT modified.\n"
        : "\n✅ LIVE RUN COMPLETE — processed emails were marked read.\n"
    );
  } catch (error) {
    console.error(
      "\nInbox processing failed:"
    );

    console.error(
      error.message
    );
  }
}

main();