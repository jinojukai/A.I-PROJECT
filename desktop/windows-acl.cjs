const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

async function secureWindowsFile(filePath, {
  platform = process.platform,
  run = execFileAsync
} = {}) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new TypeError("filePath must be a non-empty string");
  }
  if (platform !== "win32") return false;

  const options = { windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 };
  const { stdout = "" } = await run("whoami.exe", [], options);
  const identity = stdout.trim();
  if (!identity || /[\r\n\0]/u.test(identity)) {
    throw new Error("Could not determine the current Windows account for Memory key ACL");
  }

  // Reset inherited permissions, then grant access only to this account and SYSTEM.
  await run("icacls.exe", [filePath, "/reset"], options);
  await run("icacls.exe", [filePath, "/inheritance:r"], options);
  await run("icacls.exe", [
    filePath, "/grant:r", `${identity}:(F)`, "*S-1-5-18:(F)"
  ], options);
  return true;
}

module.exports = { secureWindowsFile };
