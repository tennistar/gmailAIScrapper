const path = require("path");

const knownSenders = require(
  path.join(__dirname, "config", "known-senders.json")
);

const STAR_CATEGORIES = new Set([
  "interview_request",
  "financial_alert",
  "security_alert",
  "legal_notice",
  "personal_request",
  "billing_statement",
]);

const ARCHIVE_CATEGORIES = new Set([
  "job_alert",
  "newsletter",
  "promotion",
  "fundraising",
  "social_notification",
]);

const DIRECT_INTERVIEW_PATTERNS = [
  /\bschedule(?:ing)?\b.{0,50}\binterview\b/i,
  /\binterview\b.{0,50}\bavailability\b/i,
  /\binterview\b.{0,50}\bavailable\b/i,
  /\binterview\b.{0,50}\btime slots?\b/i,
  /\bsecond[- ]round interview\b/i,
  /\bfinal[- ]round interview\b/i,
  /\bnext[- ]round interview\b/i,
  /\bwe(?:'d| would) like to interview\b/i,
  /\binvited? you\b.{0,50}\binterview\b/i,
  /\binterview invitation\b/i,
];

const SECURITY_PATTERNS = [
  /\bunauthorized\b/i,
  /\bsuspicious (?:activity|login|sign[- ]?in)\b/i,
  /\bpassword (?:was )?changed\b/i,
  /\bnew sign[- ]?in\b/i,
  /\bsecurity alert\b/i,
  /\baccount locked\b/i,
];

const FINANCIAL_ALERT_PATTERNS = [
  /\bpending debit\b/i,
  /\btransaction amount\b/i,
  /\bdeclined transaction\b/i,
  /\boverdraft\b/i,
  /\bfraud alert\b/i,
  /\bunusual transaction\b/i,
];

const JOB_ALERT_PATTERNS = [
  /\bjobs similar to\b/i,
  /\bnew jobs?\b/i,
  /\bjob alert\b/i,
  /\bjobs you may be interested in\b/i,
  /\brecommended jobs?\b/i,
  /\bnew opportunities for you\b/i,
  /\bjobs from \d+\+? job boards\b/i,
];

const PROMOTION_PATTERNS = [
  /\b\d+% off\b/i,
  /\bsale ends\b/i,
  /\bshop now\b/i,
  /\blimited[- ]time offer\b/i,
  /\bclearance\b/i,
  /\brecommended titles?\b/i,
  /\brecommended products?\b/i,
];

function extractEmailAddress(from = "") {
  const angleBracketMatch = from.match(/<([^>]+)>/);

  if (angleBracketMatch) {
    return angleBracketMatch[1].trim().toLowerCase();
  }

  const emailMatch = from.match(
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i
  );

  if (emailMatch) {
    return emailMatch[0].toLowerCase();
  }

  return from.trim().toLowerCase();
}

function matchesPattern(text, patterns) {
  return patterns.some((pattern) => pattern.test(text));
}

function findKnownSender(senderEmail, list) {
  return list.find((rule) => {
    if (rule.email) {
      return rule.email.toLowerCase() === senderEmail;
    }

    if (rule.domain) {
      return senderEmail.endsWith(
        `@${rule.domain.toLowerCase()}`
      );
    }

    return false;
  });
}

function buildRuleResult({
  category,
  priority,
  actionRequired,
  summary,
  reason,
  action,
}) {
  return {
    source: "rule",
    category,
    priority,
    action_required: actionRequired,
    confidence: "high",
    summary,
    reason,
    action,
  };
}

function evaluateHardRules(email) {
  const senderEmail = extractEmailAddress(email.from);

  const subject = email.subject || "";
  const body = email.body || "";

  const combinedText = `${subject}\n${body}`;

  const knownStarSender = findKnownSender(
    senderEmail,
    knownSenders.alwaysStar
  );

  if (knownStarSender) {
    return buildRuleResult({
      category: knownStarSender.category,
      priority: "high",
      actionRequired: true,
      summary: email.subject,
      reason: knownStarSender.reason,
      action: "star",
    });
  }

  if (
    matchesPattern(
      combinedText,
      SECURITY_PATTERNS
    )
  ) {
    return buildRuleResult({
      category: "security_alert",
      priority: "high",
      actionRequired: true,
      summary: email.subject,
      reason:
        "Security-related language indicates this message should be reviewed promptly.",
      action: "star",
    });
  }

  if (
    matchesPattern(
      combinedText,
      FINANCIAL_ALERT_PATTERNS
    )
  ) {
    return buildRuleResult({
      category: "financial_alert",
      priority: "high",
      actionRequired: true,
      summary: email.subject,
      reason:
        "The message appears to contain a financial transaction or account alert.",
      action: "star",
    });
  }

  if (
    matchesPattern(
      combinedText,
      DIRECT_INTERVIEW_PATTERNS
    )
  ) {
    return buildRuleResult({
      category: "interview_request",
      priority: "high",
      actionRequired: true,
      summary: email.subject,
      reason:
        "The message explicitly references scheduling or responding to an interview.",
      action: "star",
    });
  }

  const knownArchiveSender = findKnownSender(
    senderEmail,
    knownSenders.alwaysArchive
  );

  if (knownArchiveSender) {
    return buildRuleResult({
      category: knownArchiveSender.category,
      priority: "low",
      actionRequired: false,
      summary: email.subject,
      reason: knownArchiveSender.reason,
      action: "archive",
    });
  }

  if (
    matchesPattern(
      combinedText,
      JOB_ALERT_PATTERNS
    )
  ) {
    return buildRuleResult({
      category: "job_alert",
      priority: "low",
      actionRequired: false,
      summary: email.subject,
      reason:
        "This appears to be an automated job recommendation rather than direct employer outreach.",
      action: "archive",
    });
  }

  if (
    matchesPattern(
      combinedText,
      PROMOTION_PATTERNS
    )
  ) {
    return buildRuleResult({
      category: "promotion",
      priority: "low",
      actionRequired: false,
      summary: email.subject,
      reason:
        "The message appears to be promotional marketing or an automated recommendation.",
      action: "archive",
    });
  }

  return null;
}

function determineAction(classification) {
  if (
    classification.source === "rule" &&
    classification.action
  ) {
    return classification.action;
  }

  const {
    category,
    priority,
    action_required: actionRequired,
    confidence,
  } = classification;

  if (
    category === "billing_statement" &&
    confidence === "high"
  ) {
    return "star";
  }

  if (
    STAR_CATEGORIES.has(category) &&
    priority === "high" &&
    confidence === "high"
  ) {
    return "star";
  }

  if (
    category === "recruiter_outreach" &&
    priority === "high" &&
    actionRequired === true &&
    confidence === "high"
  ) {
    return "star";
  }

  if (
    ARCHIVE_CATEGORIES.has(category) &&
    confidence === "high"
  ) {
    return "archive";
  }

  if (
    priority === "low" &&
    actionRequired === false &&
    confidence === "high"
  ) {
    return "archive";
  }

  return "none";
}

module.exports = {
  evaluateHardRules,
  determineAction,
  extractEmailAddress,
};