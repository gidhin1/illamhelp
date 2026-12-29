// The disposable Keycloak account uses this random ASCII secret as its test authenticator.
const { createHmac } = require("node:crypto");

function codeFor(name) {
  const secret = process.env[name];
  if (!secret) throw new Error("Missing " + name + " for the test staff account");
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac("sha1", secret).update(step).digest();
  const number = digest.readUInt32BE(digest[digest.length - 1] & 15) & 0x7fffffff;
  return String(number % 1000000).padStart(6, "0");
}
function staffCode() {
  return codeFor("E2E_ADMIN_OTP_SECRET");
}

function supervisorCode() {
  return codeFor("E2E_SUPERVISOR_OTP_SECRET");
}

module.exports = { staffCode, supervisorCode };
