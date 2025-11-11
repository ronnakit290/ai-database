const vscode = require("vscode");
const OpenAI = require("openai");

module.exports = function (context) {
  return vscode.commands.registerCommand(
    "ai-database.aiSelectModel",
    async function () {
      const cfg = vscode.workspace.getConfiguration("ai-database");
      const current = cfg.get("model");
      const apiKey = await context.secrets.get("ai-database.apiKey");
      if (!apiKey) {
        const action = await vscode.window.showErrorMessage(
          "AI API Key is required to list models.",
          "Set API Key"
        );
        if (action === "Set API Key") {
          await vscode.commands.executeCommand("ai-database.aiApiKeys");
        }
        return;
      }
      const baseUrl = cfg.get("baseUrl") || "https://api.openai.com/v1";
      const client = new OpenAI({ apiKey, baseURL: baseUrl });
      try {
        const models = await client.models.list();
        const ids = (models && models.data ? models.data : [])
          .map((m) => m.id)
          .sort((a, b) => a.localeCompare(b));
        if (!ids.length) {
          vscode.window.showWarningMessage("No models found.");
          return;
        }
        const pick = await vscode.window.showQuickPick(ids, {
          placeHolder: current ? `Current: ${current}` : "Select model",
          ignoreFocusOut: true,
        });
        if (!pick) {
          return;
        }
        await cfg.update("model", pick, vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(`Model set to ${pick}.`);
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to list models: ${msg}`);
      }
    }
  );
};
