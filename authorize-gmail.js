
const fs = require("fs");
const path = require("path");
const { google } = require("googleapis");
const { authenticate } = require("@google-cloud/local-auth");

const SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
];

const CREDENTIALS_PATH = path.join(
  __dirname,
  "credentials.json"
);

const TOKEN_PATH = path.join(
  __dirname,
  "token.json"
);

async function saveCredentials(client) {
  const content = await fs.promises.readFile(
    CREDENTIALS_PATH,
    "utf8"
  );

  const keys = JSON.parse(content);
  const key = keys.installed || keys.web;

  const payload = JSON.stringify(
    {
      type: "authorized_user",
      client_id: key.client_id,
      client_secret: key.client_secret,
      refresh_token: client.credentials.refresh_token,
    },
    null,
    2
  );

  await fs.promises.writeFile(
    TOKEN_PATH,
    payload
  );
}

async function main() {
  console.log(
    "Starting Gmail authorization..."
  );

  const client = await authenticate({
    scopes: SCOPES,
    keyfilePath: CREDENTIALS_PATH,
  });

  if (!client.credentials.refresh_token) {
    throw new Error(
      "Google did not return a refresh token."
    );
  }

  await saveCredentials(client);

  const auth = google.auth.fromJSON(
    JSON.parse(
      await fs.promises.readFile(
        TOKEN_PATH,
        "utf8"
      )
    )
  );

  const tokenResponse =
    await auth.getAccessToken();

  console.log(
    "\nAuthorization successful."
  );

  console.log(
    "Access token available:",
    !!tokenResponse.token
  );

  console.log(
    "\ntoken.json has been created."
  );

  console.log(
    "Gmail modify access is now configured."
  );
}

main().catch((error) => {
  console.error(
    "\nGmail authorization failed:"
  );

  console.error(error);
});