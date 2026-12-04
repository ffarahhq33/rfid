const fs = require("node:fs");
const bcrypt = require("bcryptjs");

const password = fs.readFileSync(0, "utf8").replace(/\r?\n$/, "");
if (password.length < 12 || Buffer.byteLength(password) > 72) {
  console.error("Use at least 12 characters and at most 72 UTF-8 bytes.");
  process.exitCode = 1;
} else {
  console.log(bcrypt.hashSync(password, 12));
}
