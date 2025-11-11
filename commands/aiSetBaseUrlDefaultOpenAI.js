const vscode = require("vscode");

module.exports = function () {
  return vscode.commands.registerCommand(
    "ai-database.aiSetBaseUrlDefaultOpenAI",
    async function () {
      const cfg = vscode.workspace.getConfiguration("ai-database");
      await cfg.update(
        "baseUrl",
        "https://api.openai.com/v1",
        vscode.ConfigurationTarget.Global
      );
      vscode.window.showInformationMessage("Base URL set to OpenAI default.");
    }
  );
};
