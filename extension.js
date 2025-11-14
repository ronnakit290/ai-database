 
 

function activate(context) {
  console.log('Congratulations, your extension "ai-database" is now active!');
  const register = (factory) => {
    const d = factory(context);
    context.subscriptions.push(d);
  };
  register(require("./commands/helloWorld"));
  register(require("./commands/aiApiKeys"));
  register(require("./commands/aiSetBaseUrlDefaultOpenAI"));
  register(require("./commands/aiSelectModel"));
  register(require("./commands/generateEntity"));
  register(require("./commands/parseJsonToTable"));
  register(require("./commands/setDatabaseUrl"));
  register(require("./commands/dbListTables"));
  register(require("./commands/dbListColumns"));
  register(require("./commands/aiGenerateCode"));
  register(require("./commands/bumpPackageVersion"));
  register(require("./commands/generateFromDbTemplate"));
  register(require("./commands/generateFromDbTemplateHistory"));
  register(require("./commands/loopColumnsFromSelection"));
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
};
