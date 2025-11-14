const vscode = require("vscode");
const fs = require("fs");
const path = require("path");

function parseVersion(v) {
  const parts = String(v || "").trim().split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  return parts;
}

function bump([maj, min, pat], pos) {
  if (pos === 0) return [maj + 1, 0, 0];
  if (pos === 1) return [maj, min + 1, 0];
  return [maj, min, pat + 1];
}

async function pickPosition() {
  const items = [
    { label: "ตำแหน่งหน้า (Major)", pos: 0 },
    { label: "ตำแหน่งกลาง (Minor)", pos: 1 },
    { label: "ตำแหน่งหลัง (Patch)", pos: 2 },
  ];
  const selected = await vscode.window.showQuickPick(items, { placeHolder: "เลือกตำแหน่งที่จะเพิ่มเวอร์ชัน" });
  if (!selected) throw new Error("cancelled");
  return selected.pos;
}

function detectPkgManager(root) {
  if (fs.existsSync(path.join(root, "bun.lock"))) return "bun";
  if (fs.existsSync(path.join(root, "pnpm-lock.yaml"))) return "pnpm";
  if (fs.existsSync(path.join(root, "yarn.lock"))) return "yarn";
  if (fs.existsSync(path.join(root, "package-lock.json"))) return "npm";
  return "npm";
}

async function pickScript(scripts) {
  const keys = Object.keys(scripts || {});
  if (!keys.length) return null;
  const items = keys.map((k) => ({ label: k }));
  const selected = await vscode.window.showQuickPick(items, { placeHolder: "เลือกสคริปต์ที่จะรัน" });
  return selected?.label || null;
}

function runScript(pkgManager, script, cwd) {
  if (!script) return;
  const term = vscode.window.createTerminal({ name: "Run Script", cwd });
  let cmd = "";
  if (pkgManager === "bun") cmd = `bun run ${script}`;
  else if (pkgManager === "yarn") cmd = `yarn ${script}`;
  else if (pkgManager === "pnpm") cmd = `pnpm run ${script}`;
  else cmd = `npm run ${script}`;
  term.show(true);
  term.sendText(cmd, true);
}

async function run() {
  const wf = vscode.workspace.workspaceFolders?.[0];
  if (!wf) {
    vscode.window.showErrorMessage("ไม่พบ Workspace");
    return;
  }
  const pkgPath = path.join(wf.uri.fsPath, "package.json");
  let json;
  try {
    const text = fs.readFileSync(pkgPath, "utf8");
    json = JSON.parse(text);
  } catch {
    vscode.window.showErrorMessage("อ่าน package.json ไม่สำเร็จ");
    return;
  }
  const pos = await pickPosition().catch(() => null);
  if (pos == null) return;
  const parsed = parseVersion(json.version);
  if (!parsed) {
    json.version = "0.0.1";
  } else {
    const [a, b, c] = bump(parsed, pos);
    json.version = `${a}.${b}.${c}`;
  }
  try {
    fs.writeFileSync(pkgPath, JSON.stringify(json, null, 2) + "\n", "utf8");
    vscode.window.showInformationMessage(`อัปเดตเวอร์ชันเป็น ${json.version}`);
  } catch {
    vscode.window.showErrorMessage("บันทึก package.json ไม่สำเร็จ");
    return;
  }
  const script = await pickScript(json.scripts);
  if (!script) return;
  const pm = detectPkgManager(wf.uri.fsPath);
  runScript(pm, script, wf.uri.fsPath);
}

module.exports = function () {
  return vscode.commands.registerCommand("ai-database.bumpPackageVersion", run);
};
