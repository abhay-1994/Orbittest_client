const { spawn } = require("node:child_process");
const electronPath = require("electron");

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const args = process.argv.slice(2).filter((arg) => {
  if (arg === "--dev") {
    env.ORBIT_DEV_SERVER = "1";
    return false;
  }
  return true;
});

const child = spawn(electronPath, args, {
  stdio: "inherit",
  env
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
