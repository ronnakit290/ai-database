const vscode = require("vscode");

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
      try {
        schema = JSON.parse(text);
      } catch {
        vscode.window.showErrorMessage("Invalid JSON.");
        return;
      }
      if (!Array.isArray(schema)) {
        vscode.window.showErrorMessage("JSON must be an array of table definitions.");
        return;
      }
      const lib = await vscode.window.showQuickPick(["TypeORM", "Prisma", "Sequelize", "Mongoose"], { placeHolder: "Select database library", ignoreFocusOut: true });
      if (!lib) {
        return;
      }
      const active = editor.document.uri;
      const targetSel = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, defaultUri: active, openLabel: "Select output folder" });
      if (!targetSel || !targetSel.length) {
        return;
      }
      const outDir = targetSel[0];
      const pascal = (s) => s.replace(/[^a-zA-Z0-9]+/g, " ").split(" ").filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join("");
      const snake = (s) => s.replace(/[^a-zA-Z0-9]+/g, " ").trim().split(/\s+/).join("_").toLowerCase();
      const singular = (s) => {
        const x = String(s || '').trim();
        const l = x.toLowerCase();
        if (l.endsWith('ies')) return x.slice(0, -3) + 'y';
        if (l.endsWith('ses')) return x.slice(0, -2);
        if (l.endsWith('s') && !l.endsWith('ss')) return x.slice(0, -1);
        return x;
      };
      const mapBase = (t) => {
        const n = String(t || "").toLowerCase();
        if (n === "string" || n === "text") return "string";
        if (n === "int" || n === "integer") return "int";
        if (n === "float" || n === "double" || n === "decimal" || n === "number") return "float";
        if (n === "boolean" || n === "bool") return "boolean";
        if (n === "date") return "date";
        if (n === "datetime" || n === "timestamp") return "datetime";
        if (n === "uuid") return "uuid";
        if (n === "json") return "json";
        return "string";
      };
      const toTypeORM = (entityName, fields) => {
        const imports = new Set(["Entity", "Column"]);
        let body = "";
        for (const f of fields) {
          const name = f.name;
          const base = mapBase(f.type);
          const opts = [];
          if (base === "string") {
            opts.push(`type: 'varchar'`);
            if (f.length) opts.push(`length: ${JSON.stringify(String(f.length))}`);
          } else if (base === "int") {
            opts.push(`type: 'int'`);
          } else if (base === "float") {
            opts.push(`type: 'float'`);
          } else if (base === "boolean") {
            opts.push(`type: 'boolean'`);
          } else if (base === "date") {
            opts.push(`type: 'date'`);
          } else if (base === "datetime") {
            opts.push(`type: 'timestamp'`);
          } else if (base === "text") {
            opts.push(`type: 'text'`);
          } else if (base === "uuid") {
            opts.push(`type: 'uuid'`);
          } else if (base === "json") {
            opts.push(`type: 'json'`);
          }
          if (f.null === true) opts.push("nullable: true");
          if (f.unique === true) opts.push("unique: true");
          if (typeof f.default !== "undefined") opts.push(`default: ${JSON.stringify(f.default)}`);
          if (f.primary === true) {
            imports.add("PrimaryGeneratedColumn");
            body += `  @PrimaryGeneratedColumn()\n  ${name};\n`;
          } else {
            body += `  @Column({ ${opts.join(", ")} })\n  ${name};\n`;
          }
        }
        const imp = `import { ${Array.from(imports).join(", ")} } from "typeorm"`;
        const cls = pascal(entityName);
        const table = snake(singular(entityName));
        const code = `${imp};\n\n@Entity('${table}')\nexport class ${cls} {\n${body}}\n`;
        return { [`${snake(cls)}.entity.ts`]: code };
      };
      const toPrisma = (entityName, fields) => {
        const cls = pascal(entityName);
        let body = `model ${cls} {\n`;
        for (const f of fields) {
          const name = f.name;
          const base = mapBase(f.type);
          let t = "String";
          if (base === "int") t = "Int";
          else if (base === "float") t = "Float";
          else if (base === "boolean") t = "Boolean";
          else if (base === "date" || base === "datetime") t = "DateTime";
          else if (base === "json") t = "Json";
          let line = `  ${name} ${t}`;
          if (f.null === true) line += `?`;
          if (f.primary === true) line += ` @id`;
          if (typeof f.default !== "undefined") line += ` @default(${typeof f.default === "string" ? `"${f.default}"` : String(f.default)})`;
          if (f.unique === true) line += ` @unique`;
          body += line + `\n`;
        }
        body += `}\n`;
        return { [`${snake(cls)}.prisma`]: body };
      };
      const toSequelize = (entityName, fields) => {
        let body = "";
        for (const f of fields) {
          const base = mapBase(f.type);
          let t = "DataTypes.STRING";
          if (base === "int") t = "DataTypes.INTEGER";
          else if (base === "float") t = "DataTypes.FLOAT";
          else if (base === "boolean") t = "DataTypes.BOOLEAN";
          else if (base === "date") t = "DataTypes.DATEONLY";
          else if (base === "datetime") t = "DataTypes.DATE";
          else if (base === "text") t = "DataTypes.TEXT";
          else if (base === "uuid") t = "DataTypes.UUID";
          const opts = [];
          opts.push(`type: ${t}${base === "string" && f.length ? `(${Number.isFinite(f.length) ? f.length : ""})` : ""}`);
          if (f.null === true) opts.push("allowNull: true"); else opts.push("allowNull: false");
          if (f.unique === true) opts.push("unique: true");
          if (typeof f.default !== "undefined") opts.push(`defaultValue: ${JSON.stringify(f.default)}`);
          if (f.primary === true) opts.push("primaryKey: true");
          body += `    ${f.name}: { ${opts.join(", ")} },\n`;
        }
        const cls = pascal(entityName);
        const code = `const { DataTypes, Model } = require('sequelize');\n\nmodule.exports = (sequelize) => {\n  class ${cls} extends Model {}\n  ${cls}.init({\n${body}  }, { sequelize, modelName: '${cls}' });\n  return ${cls};\n};\n`;
        return { [`${snake(cls)}.model.js`]: code };
      };
      const toMongoose = (entityName, fields) => {
        let body = "";
        for (const f of fields) {
          const base = mapBase(f.type);
          let t = "String";
          if (base === "int" || base === "float") t = "Number";
          else if (base === "boolean") t = "Boolean";
          else if (base === "date" || base === "datetime") t = "Date";
          else if (base === "json") t = "Object";
          let opts = [];
          opts.push(`type: ${t}`);
          if (f.null === true) opts.push("required: false"); else opts.push("required: true");
          if (f.unique === true) opts.push("unique: true");
          if (typeof f.default !== "undefined") opts.push(`default: ${JSON.stringify(f.default)}`);
          body += `  ${f.name}: { ${opts.join(", ")} },\n`;
        }
        const cls = pascal(entityName);
        const code = `const mongoose = require('mongoose');\nconst schema = new mongoose.Schema({\n${body}});\nmodule.exports = mongoose.model('${cls}', schema);\n`;
        return { [`${snake(cls)}.model.js`]: code };
      };
      let files = {};
      for (const tdef of schema) {
        const entity = (tdef && (tdef.table || tdef.name)) ? (tdef.table || tdef.name) : undefined;
        const cols = Array.isArray(tdef && tdef.columns) ? tdef.columns : [];
        if (!entity || !cols.length) continue;
        let chunk = {};
        if (lib === "TypeORM") chunk = toTypeORM(entity, cols);
        else if (lib === "Prisma") chunk = toPrisma(entity, cols);
        else if (lib === "Sequelize") chunk = toSequelize(entity, cols);
        else if (lib === "Mongoose") chunk = toMongoose(entity, cols);
        for (const [k,v] of Object.entries(chunk)) { files[k] = v; }
      }
      for (const [fname, content] of Object.entries(files)) {
        const uri = vscode.Uri.joinPath(outDir, fname);
        await vscode.workspace.fs.writeFile(uri, Buffer.from(content, "utf8"));
      }
      vscode.window.showInformationMessage("Parsed JSON and generated files.");
    }
  );
};
