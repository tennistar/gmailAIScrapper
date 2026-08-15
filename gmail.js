const fs = require("fs");
const path = require("path");
const { google } = require("googleapis");

const TOKEN_PATH = path.join(
  __dirname,
  "token.json"
);

async function authorize() {
  const token = JSON.parse(
    await fs.promises.readFile(
      TOKEN_PATH,
      "utf8"
    )
  );

  return google.auth.fromJSON(token);
}

function decodeBase64Url(data = "") {
  return Buffer.from(
    data
      .replace(/-/g, "+")
      .replace(/_/g, "/"),
    "base64"
  ).toString("utf8");
}

function findTextPart(payload) {
  if (!payload) {
    return "";
  }

  if (
    payload.mimeType === "text/plain" &&
    payload.body?.data
  ) {
    return decodeBase64Url(
      payload.body.data
    );
  }

  if (payload.parts) {
    for (const part of payload.parts) {
      const text = findTextPart(part);

      if (text) {
        return text;
      }
    }
  }

  if (payload.body?.data) {
    return decodeBase64Url(
      payload.body.data
    );
  }

  return "";
}

function getHeader(headers, name) {
  const header = headers.find(
    (item) =>
      item.name.toLowerCase() ===
      name.toLowerCase()
  );

  return header?.value || "";
}

function cleanEmailBody(body) {
  return body
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(
      /[\u200B-\u200D\u2060\uFEFF\u00AD]/g,
      ""
    )
    .replace(
      /You can unsubscribe[\s\S]*$/i,
      ""
    )
    .replace(
      /Unsubscribe[\s\S]*$/i,
      ""
    )
    .replace(/\[\s*\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1500);
}

async function getUnreadPrimaryEmails(
  maxResults = 5
) {
  const auth = await authorize();

  const tokenResponse =
    await auth.getAccessToken();

  console.log(
    "Gmail authenticated:",
    !!tokenResponse.token
  );

  const gmail = google.gmail({
    version: "v1",
    auth,
  });

  const listResponse =
    await gmail.users.messages.list({
      userId: "me",

      // Only unread mail in Primary inbox.
      q: "is:unread in:inbox category:primary",

      maxResults,
    });

  const messages =
    listResponse.data.messages || [];

  if (messages.length === 0) {
    return {
      gmail,
      emails: [],
    };
  }

  const emails = [];

  for (const item of messages) {
    const messageResponse =
      await gmail.users.messages.get({
        userId: "me",
        id: item.id,
        format: "full",
      });

    const message =
      messageResponse.data;

    const headers =
      message.payload?.headers || [];

    const from = getHeader(
      headers,
      "From"
    );

    const subject = getHeader(
      headers,
      "Subject"
    );

    const date = getHeader(
      headers,
      "Date"
    );

    const rawBody =
      findTextPart(message.payload);

    const body =
      cleanEmailBody(rawBody);

    const emailForAI = `
FROM: ${from}
SUBJECT: ${subject}
DATE: ${date}

BODY:
${body}
    `.trim();

    emails.push({
      id: message.id,
      from,
      subject,
      date,
      body,
      emailForAI,
    });
  }

  return {
    gmail,
    emails,
  };
}

// ---------------------------------------------------
// Gmail mutations
// ---------------------------------------------------

async function modifyEmailLabels(
  gmail,
  messageId,
  {
    addLabelIds = [],
    removeLabelIds = [],
  } = {}
) {
  await gmail.users.messages.modify({
    userId: "me",
    id: messageId,

    requestBody: {
      addLabelIds,
      removeLabelIds,
    },
  });
}

async function markEmailRead(
  gmail,
  messageId
) {
  await modifyEmailLabels(
    gmail,
    messageId,
    {
      removeLabelIds: ["UNREAD"],
    }
  );
}

async function starEmail(
  gmail,
  messageId
) {
  await modifyEmailLabels(
    gmail,
    messageId,
    {
      addLabelIds: ["STARRED"],
    }
  );
}

async function archiveEmail(
  gmail,
  messageId
) {
  await modifyEmailLabels(
    gmail,
    messageId,
    {
      removeLabelIds: ["INBOX"],
    }
  );
}

async function applyEmailAction(
  gmail,
  messageId,
  action
) {
  const addLabelIds = [];
  const removeLabelIds = [
    // Every successfully processed message
    // becomes read.
    "UNREAD",
  ];

  if (action === "star") {
    addLabelIds.push("STARRED");
  }

  if (action === "archive") {
    removeLabelIds.push("INBOX");
  }

  await modifyEmailLabels(
    gmail,
    messageId,
    {
      addLabelIds,
      removeLabelIds,
    }
  );
}

if (require.main === module) {
  getUnreadPrimaryEmails(5)
    .then(({ emails }) => {
      console.log(
        `\nRetrieved ${emails.length} unread Primary email(s).\n`
      );

      for (const email of emails) {
        console.log(
          "----------------------------------"
        );

        console.log(
          `From: ${email.from}`
        );

        console.log(
          `Subject: ${email.subject}`
        );

        console.log(
          `Date: ${email.date}`
        );

        console.log(
          "\nCleaned body:"
        );

        console.log(
          email.body
        );

        console.log("");
      }
    })
    .catch((error) => {
      console.error(
        "\nFailed to retrieve Gmail messages:"
      );

      console.error(error);
    });
}

module.exports = {
  getUnreadPrimaryEmails,
  markEmailRead,
  starEmail,
  archiveEmail,
  applyEmailAction,
};