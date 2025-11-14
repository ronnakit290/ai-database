const vscode = require("vscode");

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
  if (n === "string" || n === "text" || n === "varchar") return "string";
  if (n === "int" || n === "integer") return "int";
  if (n === "float" || n === "double" || n === "decimal" || n === "number") return "float";
  if (n === "boolean" || n === "bool") return "boolean";
  if (n === "date") return "date";
  if (n === "datetime" || n === "timestamp") return "datetime";
  if (n === "uuid") return "uuid";
  if (n === "createdate" || n === "create_date" || n === "created_at") return "createDate";
  if (n === "updatedate" || n === "update_date" || n === "updated_at" || n === "updated_date") return "updateDate";
  if (n === "json") return "json";
  return "string";
};
const normalizeTables = (tables) => {
  const arr = Array.isArray(tables) ? tables : [];
  for (const t of arr) {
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
    if (!hasCreated) cols.push({ name: 'created_at', type: 'datetime', createDate: true, null: false });
    if (!hasUpdated) cols.push({ name: 'updated_at', type: 'datetime', updateDate: true, null: false });
    const norm = [];
    for (const c of cols) {
      const x = { ...c };
      const rtab = x.refTable || x.ref_table || (x.references && x.references.table) || (x.fk && x.fk.table);
      const rcol = x.refColumn || x.ref_column || (x.references && x.references.column) || (x.fk && x.fk.column);
      if (!x.references && (rtab || rcol)) x.references = { table: String(rtab || ''), column: String(rcol || '') };
      if (typeof x.relation === 'string') x.relation = x.relation.toLowerCase();
      if (typeof x.onDelete === 'string') x.onDelete = x.onDelete.toLowerCase();
      if (typeof x.onUpdate === 'string') x.onUpdate = x.onUpdate.toLowerCase();
      if (String(x.type || '').toLowerCase() === 'varchar') { if (!x.length) x.length = 255; x.type = 'string'; }
      delete x.refTable; delete x.ref_table; delete x.refColumn; delete x.ref_column; delete x.fk;
      norm.push(x);
    }
    t.columns = norm;
  }
  return arr;
};
const toTypeORM = (entityName, fields, variant) => {
  const cls = pascal(singular(entityName));
  const table = snake(singular(entityName));
  const buildColumnOpts = (f) => {
    const isCreate = String(f.type || '').toLowerCase() === 'createdate' || f.createDate === true;
    const isUpdate = String(f.type || '').toLowerCase() === 'updatedate' || f.updateDate === true;
    const base = isCreate || isUpdate ? 'datetime' : mapBase(f.type);
    const opts = [];
    if (base === "string") { opts.push(`type: 'varchar'`); if (f.length) opts.push(`length: ${f.length}`); }
    else if (base === "int") { opts.push(`type: 'int'`); }
    else if (base === "float") { opts.push(`type: 'float'`); }
    else if (base === "boolean") { opts.push(`type: 'boolean'`); }
    else if (base === "date") { opts.push(`type: 'date'`); }
    else if (base === "datetime") { opts.push(`type: 'timestamp'`); }
    else if (base === "text") { opts.push(`type: 'text'`); }
    else if (base === "uuid") { opts.push(`type: 'uuid'`); }
    else if (base === "json") { opts.push(`type: 'json'`); }
    if (f.null === true) opts.push("nullable: true");
    if (f.unique === true) opts.push("unique: true");
    if (typeof f.default !== "undefined") opts.push(`default: ${JSON.stringify(f.default)}`);
    if (f.primary === true) opts.push("primary: true");
    if (base === 'uuid' && String(f.generated || '').toLowerCase() === 'uuid') opts.push("generated: true");
    if (base === 'int' && (f.generated === true || String(f.generated).toLowerCase() === 'true')) opts.push("generated: true");
    if (isCreate) opts.push("createDate: true");
    if (isUpdate) opts.push("updateDate: true");
    return `{ ${opts.join(", ")} }`;
  };
  if (variant === "typeorm js (new EntitySchema) es5") {
    let cols = [];
    for (const f of fields) cols.push(`    ${f.name}: ${buildColumnOpts(f)}`);
    let rels = [];
    for (const f of fields) {
      const refTab = f && f.references && f.references.table; if (!refTab) continue;
      const relType = (f.relation || 'many-to-one').toLowerCase();
      const refCol = (f.references && f.references.column) ? f.references.column : 'id';
      const key = (String(f.name || '').toLowerCase().endsWith('_id')) ? f.name.slice(0, -3) : singular(refTab);
      const target = pascal(singular(refTab));
      const opts = [];
      opts.push(`type: '${relType}'`);
      opts.push(`target: '${target}'`);
      opts.push(`joinColumn: { name: '${f.name}', referencedColumnName: '${refCol}' }`);
      if (f.onDelete) opts.push(`onDelete: '${String(f.onDelete).toLowerCase()}'`);
      if (f.onUpdate) opts.push(`onUpdate: '${String(f.onUpdate).toLowerCase()}'`);
      rels.push(`    ${key}: { ${opts.join(', ')} }`);
    }
    const relBlock = rels.length ? `,\n  relations: {\n${rels.join(',\n')}\n  }` : '';
    const code = `const { EntitySchema } = require("typeorm");\n\nconst ${cls}Entity = new EntitySchema({\n  name: '${cls}',\n  tableName: '${table}',\n  columns: {\n${cols.join(",\n")}\n  }${relBlock}\n});\n\nmodule.exports = ${cls}Entity;\n`;
    return { [`${snake(cls)}.entity.js`]: code };
  } else if (variant === "typeorm js (new EntitySchema) es6") {
    let cols = [];
    for (const f of fields) cols.push(`    ${f.name}: ${buildColumnOpts(f)}`);
    let rels = [];
    for (const f of fields) {
      const refTab = f && f.references && f.references.table; if (!refTab) continue;
      const relType = (f.relation || 'many-to-one').toLowerCase();
      const refCol = (f.references && f.references.column) ? f.references.column : 'id';
      const key = (String(f.name || '').toLowerCase().endsWith('_id')) ? f.name.slice(0, -3) : singular(refTab);
      const target = pascal(singular(refTab));
      const opts = [];
      opts.push(`type: '${relType}'`);
      opts.push(`target: '${target}'`);
      opts.push(`joinColumn: { name: '${f.name}', referencedColumnName: '${refCol}' }`);
      if (f.onDelete) opts.push(`onDelete: '${String(f.onDelete).toLowerCase()}'`);
      if (f.onUpdate) opts.push(`onUpdate: '${String(f.onUpdate).toLowerCase()}'`);
      rels.push(`    ${key}: { ${opts.join(', ')} }`);
    }
    const relBlock = rels.length ? `,\n  relations: {\n${rels.join(',\n')}\n  }` : '';
    const code = `import { EntitySchema } from "typeorm";\n\nconst ${cls}Entity = new EntitySchema({\n  name: '${cls}',\n  tableName: '${table}',\n  columns: {\n${cols.join(",\n")}\n  }${relBlock}\n});\n\nexport default ${cls}Entity;\n`;
    return { [`${snake(cls)}.entity.js`]: code };
  } else {
    const imports = new Set(["Entity", "Column"]);
    let body = "";
    for (const f of fields) {
      const name = f.name;
      const isCreate = String(f.type || '').toLowerCase() === 'createdate' || f.createDate === true || String(name || '').toLowerCase() === 'created_at';
      const isUpdate = String(f.type || '').toLowerCase() === 'updatedate' || f.updateDate === true || String(name || '').toLowerCase() === 'updated_at';
      const base = mapBase(f.type);
      const opts = toTypeORM.__bco(f).slice(2, -2);
      if (String(opts).includes("primary: true")) {
        imports.add("PrimaryGeneratedColumn");
        const useUuid = base === 'uuid' || String(f.generated || '').toLowerCase() === 'uuid';
        body += `  @PrimaryGeneratedColumn(${useUuid ? `'uuid'` : ``})`+"\n"+`  ${name};`+"\n";
      } else if (isCreate) {
        imports.add("CreateDateColumn");
        body += `  @CreateDateColumn()`+"\n"+`  ${name}: Date;`+"\n";
      } else if (isUpdate) {
        imports.add("UpdateDateColumn");
        body += `  @UpdateDateColumn()`+"\n"+`  ${name}: Date;`+"\n";
      } else {
        body += `  @Column({ ${opts} })\n  ${name};\n`;
      }
    }
    const imp = `import { ${Array.from(imports).join(", ")} } from "typeorm"`;
    const code = `${imp};\n\n@Entity('${table}')\nexport class ${cls} {\n${body}}\n`;
    return { [`${snake(cls)}.entity.ts`]: code };
  }
};

toTypeORM.__bco = (f) => {
  const isCreate = String(f.type || '').toLowerCase() === 'createdate' || f.createDate === true;
  const isUpdate = String(f.type || '').toLowerCase() === 'updatedate' || f.updateDate === true;
  const base = isCreate || isUpdate ? 'datetime' : mapBase(f.type);
  const opts = [];
  if (base === "string") { opts.push(`type: 'varchar'`); if (f.length) opts.push(`length: ${f.length}`); }
  else if (base === "int") { opts.push(`type: 'int'`); }
  else if (base === "float") { opts.push(`type: 'float'`); }
  else if (base === "boolean") { opts.push(`type: 'boolean'`); }
  else if (base === "date") { opts.push(`type: 'date'`); }
  else if (base === "datetime") { opts.push(`type: 'timestamp'`); }
  else if (base === "text") { opts.push(`type: 'text'`); }
  else if (base === "uuid") { opts.push(`type: 'uuid'`); }
  else if (base === "json") { opts.push(`type: 'json'`); }
  if (f.null === true) opts.push("nullable: true");
  if (f.unique === true) opts.push("unique: true");
  if (typeof f.default !== "undefined") opts.push(`default: ${JSON.stringify(f.default)}`);
  if (f.primary === true) opts.push("primary: true");
  if (base === 'uuid' && String(f.generated || '').toLowerCase() === 'uuid') opts.push("generated: true");
  if (base === 'int' && (f.generated === true || String(f.generated).toLowerCase() === 'true')) opts.push("generated: true");
  if (isCreate) opts.push("createDate: true");
  if (isUpdate) opts.push("updateDate: true");
  return `{ ${opts.join(", ")} }`;
};

const toPrisma = (entityName, fields) => {
  const cls = pascal(singular(entityName));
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
  const cls = pascal(singular(entityName));
  const table = snake(singular(entityName));
  const code = `const { DataTypes, Model } = require('sequelize');\n\nmodule.exports = (sequelize) => {\n  class ${cls} extends Model {}\n  ${cls}.init({\n${body}  }, { sequelize, modelName: '${cls}', tableName: '${table}' });\n  return ${cls};\n};\n`;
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
  const cls = pascal(singular(entityName));
  const code = `const mongoose = require('mongoose');\nconst schema = new mongoose.Schema({\n${body}});\nmodule.exports = mongoose.model('${cls}', schema);\n`;
  return { [`${snake(cls)}.model.js`]: code };
};

const buildNameFromTemplate = (templateName, entity) => {
  const base = String(entity || "");
  const sing = singular(base);
  const title = pascal(sing);
  const camel = title ? title.charAt(0).toLowerCase() + title.slice(1) : "";
  const lower = sing.replace(/[^a-zA-Z0-9]+/g, " ").trim().toLowerCase().replace(/\s+/g, "");
  const snakeName = snake(sing);
  return String(templateName)
    .replace(/\{\{\s*name_title\s*\}\}/g, title)
    .replace(/\{\{\s*name_camel\s*\}\}/g, camel)
    .replace(/\{\{\s*name_lower\s*\}\}/g, lower)
    .replace(/\{\{\s*name\s*\}\}/g, snakeName);
};

module.exports = async function jsonToFile(opts) {
  const tablesRaw = Array.isArray(opts && opts.tables) ? opts.tables : [];
  let tables = normalizeTables(tablesRaw.map(t => ({...t})));
  if (opts && opts.enableTablePick) {
    const names = tables.map(t => String((t && (t.table || t.name || t.table_name)) || "")).filter(Boolean);
    if (names.length) {
      const def = new Set(["user","users","role","roles"]);
      const items = names.map(n => ({ label: n }));
      const qp = vscode.window.createQuickPick();
      qp.title = "เลือกตารางที่จะ generate";
      qp.canSelectMany = true;
      qp.items = items;
      qp.selectedItems = items.filter(i => def.has(i.label.toLowerCase()));
      qp.ignoreFocusOut = true;
      const picked = await new Promise(resolve => {
        qp.onDidAccept(() => { resolve(qp.selectedItems); qp.hide(); });
        qp.onDidHide(() => resolve(undefined));
        qp.show();
      });
      if (picked && picked.length) {
        const chosen = new Set(picked.map(p => p.label));
        tables = tables.filter(t => chosen.has(String((t && (t.table || t.name || t.table_name)) || "")));
      }
    }
  }
  let lib = opts && opts.lib ? opts.lib : null;
  if (!lib) lib = await vscode.window.showQuickPick(["TypeORM", "Prisma", "Sequelize", "Mongoose"], { placeHolder: "Select database library", ignoreFocusOut: true });
  if (!lib) return { files: {} };
  let typeormVariant = opts && opts.typeormVariant ? opts.typeormVariant : null;
  if (lib === "TypeORM" && !typeormVariant) {
    typeormVariant = await vscode.window.showQuickPick([
      "typeorm js (new EntitySchema) es5",
      "typeorm js (new EntitySchema) es6",
      "typeorm ts"
    ], { placeHolder: "Select TypeORM variant", ignoreFocusOut: true });
    if (!typeormVariant) return { files: {} };
  }
  const outDir = opts && opts.outDir ? opts.outDir : null;
  if (!outDir) return { files: {} };
  try { await vscode.workspace.fs.createDirectory(outDir); } catch {}
  let files = {};
  for (const tdef of tables) {
    const entity = (tdef && (tdef.table || tdef.name || tdef.table_name)) ? (tdef.table || tdef.name || tdef.table_name) : undefined;
    const cols = Array.isArray(tdef && tdef.columns) ? tdef.columns : [];
    if (!entity || !cols.length) continue;
    let chunk = {};
    if (lib === "TypeORM") chunk = toTypeORM(entity, cols, typeormVariant || "typeorm ts");
    else if (lib === "Prisma") chunk = toPrisma(entity, cols);
    else if (lib === "Sequelize") chunk = toSequelize(entity, cols);
    else if (lib === "Mongoose") chunk = toMongoose(entity, cols);
    if (opts && opts.templateName) {
      const fname = buildNameFromTemplate(opts.templateName, entity);
      const content = Object.values(chunk)[0] || "";
      files[fname] = content;
    } else {
      for (const [k,v] of Object.entries(chunk)) files[k] = v;
    }
  }
  for (const [fname, content] of Object.entries(files)) {
    const uri = vscode.Uri.joinPath(outDir, fname);
    await vscode.workspace.fs.writeFile(uri, Buffer.from(content, "utf8"));
  }
  return { files };
}
