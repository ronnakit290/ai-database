const vscode = require("vscode");

module.exports = function (context) {
  return vscode.commands.registerCommand("ai-database.aiApiKeys", async function () {
    const key = await vscode.window.showInputBox({
      prompt: "Enter AI API Key",
      placeHolder: "sk-...",
      password: true,
      ignoreFocusOut: true,
      validateInput: (v) => (v && v.trim().length > 0 ? null : "Required"),
    });
    if (!key) {
      return;
    }
    await context.secrets.store("ai-database.apiKey", key);
    vscode.window.showInformationMessage("AI API Key saved.");
  });
};
