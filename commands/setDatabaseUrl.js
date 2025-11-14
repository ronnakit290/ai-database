const vscode = require("vscode");

module.exports = function (context) {
  return vscode.commands.registerCommand("ai-database.setDatabaseUrl", async function () {
    const oldUrl = await context.secrets.get("ai-database.dbUrl");
    const url = await vscode.window.showInputBox({
      prompt: "Enter Database URL",
      value: oldUrl || "",
      placeHolder: "postgres://user:pass@host:5432/dbname",
      ignoreFocusOut: true,
      validateInput: (v) => (v && v.trim().length > 0 ? null : "Required"),
    });
    if (!url) {
      return;
    }
    await context.secrets.store("ai-database.dbUrl", url.trim());
    vscode.window.showInformationMessage("Database URL saved.");
  });
};
