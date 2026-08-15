# Local Email AI

A local Gmail triage system that uses deterministic rules plus a local Qwen model through `llama.cpp`.

The goal is to automatically review unread emails in the Gmail Primary inbox, classify them, and decide whether they should be starred, archived, or simply marked as read.

## Current Features

- Reads unread emails from the Gmail Primary inbox only
- Ignores Gmail Promotions and Social tabs
- Processes multiple emails per run
- Uses deterministic rules before calling the local AI
- Uses a local Qwen model for ambiguous emails
- Classifies messages into categories such as:
  - interview requests
  - recruiter outreach
  - job alerts
  - financial alerts
  - security alerts
  - billing statements
  - newsletters
  - promotions
  - social notifications
- Stars important emails
- Archives low-priority emails
- Marks every successfully processed email as read
- Supports a dry-run mode that makes no Gmail changes
- Keeps personal sender preferences in a separate config file
- Keeps AI reasoning instructions in a separate skill file

## Project Structure

```text
local-email-ai/
│
├── authorize-gmail.js
├── gmail.js
├── classify-email.js
├── rules.js
│
├── skills/
│   └── email-triage.md
│
├── config/
│   └── known-senders.json
│
├── logs/
│
├── credentials.json
├── token.json
├── package.json
└── README.md
```

## What Each File Does

### `authorize-gmail.js`

Handles Google OAuth authorization.

Run this when:

- setting up Gmail access for the first time
- changing Gmail scopes
- replacing or regenerating `token.json`

The current Gmail scope should be:

```text
https://www.googleapis.com/auth/gmail.modify
```

This allows the project to read email, mark messages read, star them, and archive them.

### `gmail.js`

Handles Gmail API operations.

Current responsibilities include:

- authenticating with `token.json`
- retrieving unread Primary inbox messages
- decoding email bodies
- cleaning email text
- marking emails as read
- starring emails
- archiving emails

The current Gmail search is:

```text
is:unread in:inbox category:primary
```

### `rules.js`

Contains deterministic email triage logic.

Rules run before the local AI.

Examples:

- known Ally alerts can be starred immediately
- known LinkedIn job alerts can be archived immediately
- job-board recommendation subjects can be archived
- strong financial alerts can be starred
- explicit interview scheduling language can be starred

If no hard rule matches, the message is sent to the local AI.

### `skills/email-triage.md`

This is the reasoning guide for the local model.

It acts similarly to a `SKILL.md` file used by AI coding agents.

It explains distinctions such as:

- a job posting is not an interview request
- a job-board digest is not recruiter outreach
- billing statements should generally be reviewed
- automated product recommendations are not personal requests
- fundraising urgency is not necessarily personal urgency

This file should be updated when the model makes a general reasoning mistake.

### `config/known-senders.json`

Stores sender-specific preferences.

Use this when a specific sender should consistently be treated a certain way.

Example:

```json
{
  "alwaysStar": [
    {
      "email": "email@alert.ally.com",
      "category": "financial_alert",
      "reason": "Known Ally Bank account alert sender that should be reviewed."
    }
  ],
  "alwaysArchive": [
    {
      "email": "jobs-noreply@linkedin.com",
      "category": "job_alert",
      "reason": "Automated LinkedIn job recommendations, not direct recruiter outreach."
    }
  ]
}
```

A useful rule of thumb:

- Sender-specific preference → `known-senders.json`
- Deterministic category logic → `rules.js`
- AI reasoning behavior → `skills/email-triage.md`

## Local AI

The project currently uses `llama.cpp` with a local Qwen model.

Current model:

```text
Qwen2.5 1.5B Instruct Q4_K_M
```

Current model file:

```text
models/qwen/qwen2.5-1.5b-instruct-q4_k_m.gguf
```

The local API is provided by `llama-server`.

Start it from the `llama.cpp` directory:

```bash
./build/bin/llama-server \
  -m models/qwen/qwen2.5-1.5b-instruct-q4_k_m.gguf \
  --port 8080
```

The email project connects to:

```text
http://127.0.0.1:8080/v1/chat/completions
```

## Gmail Authorization

The project uses a Google Cloud Desktop OAuth application.

Required files:

```text
credentials.json
token.json
```

`credentials.json` comes from the Google Cloud project.

`token.json` is generated locally after authorization.

To authorize Gmail:

```bash
node authorize-gmail.js
```

If changing Gmail permissions, remove the old token first:

```bash
rm token.json
node authorize-gmail.js
```

The browser should open and ask for Google authorization.

## Running the Email Triage

### Live Mode

```bash
node classify-email.js
```

Live mode can modify Gmail.

Current behavior:

```text
STAR
→ star email
→ mark read

ARCHIVE
→ archive email
→ mark read

NONE
→ leave email in inbox
→ mark read
```

Because processed messages are marked read, the next run will not classify them again.

### Dry Run

```bash
node classify-email.js --dry-run
```

Dry-run mode:

- retrieves real emails
- applies rules
- runs the local AI
- shows what actions would happen
- does not modify Gmail

Use this whenever testing new rules or skill changes.

## Current Decision Flow

```text
Unread Primary Email
        │
        ▼
     rules.js
        │
        ├── Known decision
        │       │
        │       ▼
        │   Classification
        │
        └── Unknown / ambiguous
                │
                ▼
       skills/email-triage.md
                │
                ▼
            Local Qwen
                │
                ▼
          Classification
                │
                ▼
         determineAction()
                │
        ┌───────┼────────┐
        ▼       ▼        ▼
      STAR   ARCHIVE    NONE
        │       │        │
        └───────┴────────┘
                │
                ▼
            MARK READ
```

## Current Categories

The classifier currently supports:

```text
interview_request
recruiter_outreach
job_alert
financial_alert
security_alert
legal_notice
billing_statement
medical_account_notice
personal_request
account_notice
newsletter
promotion
fundraising
social_notification
unknown
```

## Current Priority Levels

```text
high
medium
low
```

The local model also returns:

```text
action_required
confidence
summary
reason
```

Example:

```json
{
  "category": "interview_request",
  "priority": "high",
  "action_required": true,
  "confidence": "high",
  "summary": "Company requests interview availability.",
  "reason": "The sender explicitly asks the recipient to schedule an interview."
}
```

## Important Classification Rules

### Job Search

These should usually be HIGH:

- real interview requests
- requests for interview availability
- interview confirmations
- interview rescheduling
- interview cancellations
- offer letters
- assessments with deadlines
- direct recruiter requests that require a response

These should usually be LOW:

- LinkedIn job recommendations
- Lensa job alerts
- Indeed alerts
- aggregated job postings
- "Jobs similar to..."
- "New jobs for you"
- generic job-board notifications

A job posting is not an interview request.

### Billing

Routine billing statements should normally be:

```text
category: billing_statement
priority: medium
action: star
```

Urgent payment failures, overdue notices, collections, or unusual balances may be HIGH.

### Financial Alerts

Examples:

- unusual transaction
- pending debit above a threshold
- fraud alert
- declined transaction
- overdraft

These are generally star-worthy.

### Promotions

Examples:

- retail sales
- coupons
- product recommendations
- marketing emails
- special offers

These are generally archive-worthy.

## Improving the System

When the classifier makes a mistake, decide which layer should be improved.

### Add to `known-senders.json`

Use this when:

> "Emails from this exact sender should always behave this way."

Example:

```text
jobs-noreply@linkedin.com
→ always archive
```

### Change `rules.js`

Use this when:

> "This subject/body pattern should always mean the same thing."

Example:

```text
"jobs similar to"
→ job_alert
→ archive
```

### Change `skills/email-triage.md`

Use this when:

> "The AI misunderstood the meaning of the message."

Example:

```text
A personalized product recommendation is not a personal request.
```

## Performance Strategy

The project intentionally uses deterministic rules before AI inference.

This is important because the current computer is an older Intel Mac with limited memory.

Ideal behavior:

```text
obvious email
→ JavaScript rule
→ ~0 seconds

ambiguous email
→ local Qwen
→ AI inference
```

The goal is to have JavaScript handle most routine mail while reserving the AI for messages that require actual interpretation.

## Possible Next Steps

Planned improvements include:

- process more than 5 emails per run
- keep a local processed-email log
- add a `weather_alert` category
- add immediate-alert categories
- send important summaries to Slack
- send emergency alerts immediately
- send a digest after a certain number of important emails
- automatically run every few minutes with `launchd`
- automatically start `llama-server`
- test Qwen2.5 3B as a stronger local classifier
- compare model accuracy and processing time
- store corrected classifications for future evaluation

## Safety

Keep these files private:

```text
credentials.json
token.json
```

They should not be committed to Git.

Recommended `.gitignore` entries:

```gitignore
credentials.json
token.json
node_modules/
logs/
.DS_Store
```

## Quick Reference

Start the model server:

```bash
cd ~/llama.cpp

./build/bin/llama-server \
  -m models/qwen/qwen2.5-1.5b-instruct-q4_k_m.gguf \
  --port 8080
```

Go to the project:

```bash
cd ~/local-email-ai
```

Test without changing Gmail:

```bash
node classify-email.js --dry-run
```

Run for real:

```bash
node classify-email.js
```

Re-authorize Gmail:

```bash
rm token.json
node authorize-gmail.js
```
