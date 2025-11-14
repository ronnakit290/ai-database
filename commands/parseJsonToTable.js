const vscode = require("vscode");
const jsonToFile = require("../utils/jsonToFile");

module.exports = function () {
  return vscode.commands.registerCommand(
    "ai-database.parseJsonToTable",
    async function () {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        return;
      }
      const sel = editor.selection;
      const text = editor.document.getText(sel);
      if (!text || !text.trim()) {
        vscode.window.showErrorMessage("Select JSON text first.");
        return;
      }
      let schema;
      let tables;
      try {
        schema = JSON.parse(text);
      } catch {
        vscode.window.showErrorMessage("Invalid JSON.");
        return;
      }
      if (Array.isArray(schema) && schema.length === 2 && typeof schema[0] === 'string' && Array.isArray(schema[1])) {
        tables = schema[1];
      } else if (Array.isArray(schema)) {
        tables = schema;
      } else {
        vscode.window.showErrorMessage("JSON must be an array of table definitions or [\"db name\", [tables...]].");
        return;
      }
      for (const t of tables) {
        const cols = Array.isArray(t && t.columns) ? t.columns : [];
        for (const c of cols) {
          if (String(c && c.name).toLowerCase() === 'updated_date') c.name = 'updated_at';
          if (String(c && c.name).toLowerCase() === 'id') {
            c.type = 'int';
            c.primary = true;
            c.null = false;
            c.generated = true;
          }
        }
        const hasCreated = cols.some(c => String(c && c.name).toLowerCase() === 'created_at');
        const hasUpdated = cols.some(c => String(c && c.name).toLowerCase() === 'updated_at');
        if (!hasCreated) {
          cols.push({ name: 'created_at', type: 'datetime', createDate: true, null: false });
        }
        if (!hasUpdated) {
          cols.push({ name: 'updated_at', type: 'datetime', updateDate: true, null: false });
        }
        const norm = [];
        for (const c of cols) {
          const x = { ...c };
          const rtab = x.refTable || x.ref_table || (x.references && x.references.table) || (x.fk && x.fk.table);
          const rcol = x.refColumn || x.ref_column || (x.references && x.references.column) || (x.fk && x.fk.column);
          if (!x.references && (rtab || rcol)) x.references = { table: String(rtab || ''), column: String(rcol || '') };
          if (typeof x.relation === 'string') x.relation = x.relation.toLowerCase();
          if (typeof x.onDelete === 'string') x.onDelete = x.onDelete.toLowerCase();
          if (typeof x.onUpdate === 'string') x.onUpdate = x.onUpdate.toLowerCase();
          if (String(x.type || '').toLowerCase() === 'varchar') {
            if (!x.length) x.length = 255;
            x.type = 'string';
          }
          delete x.refTable; delete x.ref_table; delete x.refColumn; delete x.ref_column; delete x.fk;
          norm.push(x);
        }
        t.columns = norm;
      }
      const active = editor.document.uri;
      const targetSel = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, defaultUri: active, openLabel: "Select output folder" });
      if (!targetSel || !targetSel.length) {
        return;
      }
      const outDir = targetSel[0];
      await jsonToFile({ tables, outDir });
      vscode.window.showInformationMessage("Parsed JSON and generated files.");
    }
  );
};
