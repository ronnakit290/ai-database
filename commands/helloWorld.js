const vscode = require("vscode");

module.exports = function () {
  return vscode.commands.registerCommand("ai-database.helloWorld", function () {
    vscode.window.showInformationMessage("Hello World from ai-database!");
  });
};
