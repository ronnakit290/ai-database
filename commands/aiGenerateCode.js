const vscode = require("vscode");
const OpenAI = require("openai");

module.exports = function (context) {
  return vscode.commands.registerCommand(
    "ai-database.aiGenerateCode",
    async function () {
      const cfg = vscode.workspace.getConfiguration("ai-database");
      const apiKey = await context.secrets.get("ai-database.apiKey");
      if (!apiKey) {
        const action = await vscode.window.showErrorMessage(
          "ต้องตั้งค่า AI API Key ก่อน",
          "ตั้งค่า API Key"
        );
        if (action === "ตั้งค่า API Key") {
          await vscode.commands.executeCommand("ai-database.aiApiKeys");
        }
        return;
      }
      const baseUrl = cfg.get("baseUrl") || "https://api.openai.com/v1";
      const model = cfg.get("model") || "gpt-4o-mini";
      const presetKey = "ai-database.aiGenerateCode.presets";
      const getPresets = () => context.globalState.get(presetKey) || [];
      const setPresets = async (list) => {
        await context.globalState.update(presetKey, list);
      };
      const uid = () =>
        `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const findPreset = (id) => getPresets().find((x) => x.id === id);
      const managePresets = async () => {
        let useId = null;
        let done = false;
        while (!done) {
          const list = getPresets();
          const pick = await vscode.window.showQuickPick(
            [
              { label: "เพิ่มพรีเซ็ตใหม่", k: "create" },
              ...list.map((p) => ({
                label: p.name,
                description: "เปิดตัวเลือก",
                k: "open",
                id: p.id,
              })),
              { label: "เสร็จสิ้น", k: "done" },
            ],
            { placeHolder: "จัดการพรีเซ็ต", ignoreFocusOut: true }
          );
          if (!pick) break;
          if (pick.k === "done") {
            done = true;
            break;
          }
          if (pick.k === "create") {
            const name = await vscode.window.showInputBox({
              prompt: "ชื่อพรีเซ็ต",
              ignoreFocusOut: true,
              validateInput: (v) => (v && v.trim() ? null : "จำเป็นต้องกรอก"),
            });
            if (!name) continue;
            const f = await vscode.window.showInputBox({
              prompt: "รูปแบบ/เทคโนโลยี",
              placeHolder: "เช่น React + Tailwind + shadcn/ui",
              ignoreFocusOut: true,
            });
            if (f === undefined) continue;
            const d = await vscode.window.showInputBox({
              prompt: "รายละเอียด/บริบท ของโปรเจค",
              placeHolder: "คำอธิบายสั้นๆของระบบและข้อกำหนด",
              ignoreFocusOut: true,
            });
            if (d === undefined) continue;
            const g = await vscode.window.showInputBox({
              prompt: "กลุ่มหน้าที่ต้องการ (คั่นด้วย ,)",
              placeHolder: "เช่น Login, Register, Dashboard",
              ignoreFocusOut: true,
            });
            if (g === undefined) continue;
            const n = {
              id: uid(),
              name,
              framework: f || "",
              details: d || "",
              groups: g || "",
              updatedAt: Date.now(),
            };
            await setPresets([...list, n]);
            const after = await vscode.window.showQuickPick(
              [
                { label: "ใช้พรีเซ็ตนี้", k: "use" },
                { label: "กลับไปหน้ารายการ", k: "back" },
              ],
              { placeHolder: "บันทึกพรีเซ็ตแล้ว", ignoreFocusOut: true }
            );
            if (after && after.k === "use") {
              useId = n.id;
              done = true;
            }
            continue;
          }
          if (pick.k === "open") {
            const cur = findPreset(pick.id);
            if (!cur) continue;
            const act = await vscode.window.showQuickPick(
              [
                { label: "ใช้พรีเซ็ตนี้", k: "use" },
                { label: "แก้ไขค่า", k: "edit" },
                { label: "เปลี่ยนชื่อ", k: "rename" },
                { label: "ลบ", k: "delete" },
                { label: "กลับ", k: "back" },
              ],
              { placeHolder: cur.name, ignoreFocusOut: true }
            );
            if (!act || act.k === "back") continue;
            if (act.k === "use") {
              useId = cur.id;
              done = true;
              continue;
            }
            if (act.k === "edit") {
              const f = await vscode.window.showInputBox({
                prompt: "รูปแบบ/เทคโนโลยี",
                value: cur.framework || "",
                ignoreFocusOut: true,
              });
              if (f === undefined) continue;
              const d = await vscode.window.showInputBox({
                prompt: "รายละเอียด/บริบท ของโปรเจค",
                value: cur.details || "",
                ignoreFocusOut: true,
              });
              if (d === undefined) continue;
              const g = await vscode.window.showInputBox({
                prompt: "กลุ่มหน้าที่ต้องการ (คั่นด้วย ,)",
                value: cur.groups || "",
                ignoreFocusOut: true,
              });
              if (g === undefined) continue;
              const list2 = getPresets().map((x) =>
                x.id === cur.id
                  ? {
                      ...x,
                      framework: f || "",
                      details: d || "",
                      groups: g || "",
                      updatedAt: Date.now(),
                    }
                  : x
              );
              await setPresets(list2);
              continue;
            }
            if (act.k === "rename") {
              const name = await vscode.window.showInputBox({
                prompt: "ชื่อพรีเซ็ตใหม่",
                value: cur.name,
                ignoreFocusOut: true,
                validateInput: (v) => (v && v.trim() ? null : "จำเป็นต้องกรอก"),
              });
              if (!name) continue;
              const list2 = getPresets().map((x) =>
                x.id === cur.id ? { ...x, name, updatedAt: Date.now() } : x
              );
              await setPresets(list2);
              continue;
            }
            if (act.k === "delete") {
              const conf = await vscode.window.showWarningMessage(
                `ลบพรีเซ็ต: ${cur.name}`,
                { modal: true },
                "ลบ"
              );
              if (conf === "ลบ") {
                const list2 = getPresets().filter((x) => x.id !== cur.id);
                await setPresets(list2);
              }
              continue;
            }
          }
        }
        return { useId };
      };
      let usePreset = null;
      const initial = await vscode.window.showQuickPick(
        [
          { label: "ไม่ใช้พรีเซ็ต", k: "none" },
          {
            label: "ใช้พรีเซ็ต",
            k: "use",
            description: getPresets().length ? undefined : "ยังไม่มี",
          },
          { label: "จัดการพรีเซ็ต", k: "manage" },
        ],
        { placeHolder: "เลือกพรีเซ็ตหรือดำเนินการต่อ", ignoreFocusOut: true }
      );
      if (!initial) return;
      if (initial.k === "manage") {
        const res = await managePresets();
        if (res && res.useId) {
          usePreset = findPreset(res.useId) || null;
        }
      }
      if (initial.k === "use" && !usePreset) {
        const list = getPresets();
        if (!list.length) {
          vscode.window.showInformationMessage("ยังไม่มีพรีเซ็ต");
        } else {
          const pick = await vscode.window.showQuickPick(
            list.map((p) => ({ label: p.name, id: p.id })),
            { placeHolder: "เลือกพรีเซ็ต", ignoreFocusOut: true }
          );
          if (pick) usePreset = findPreset(pick.id) || null;
        }
      }
      let framework = "";
      let details = "";
      let groups = "";
      framework = await vscode.window.showInputBox({
        prompt: "รูปแบบ/เทคโนโลยี",
        placeHolder: "เช่น React + Tailwind + shadcn/ui",
        value: usePreset ? usePreset.framework || "" : undefined,
        ignoreFocusOut: true,
      });
      if (framework === undefined) return;
      details = await vscode.window.showInputBox({
        prompt: "รายละเอียด/บริบท ของโปรเจค",
        placeHolder: "คำอธิบายสั้นๆของระบบและข้อกำหนด",
        value: usePreset ? usePreset.details || "" : undefined,
        ignoreFocusOut: true,
      });
      if (details === undefined) return;
      groups = await vscode.window.showInputBox({
        prompt: "กลุ่มหน้าที่ต้องการ (คั่นด้วย ,)",
        placeHolder: "เช่น Login, Register, Dashboard",
        value: usePreset ? usePreset.groups || "" : undefined,
        ignoreFocusOut: true,
      });
      if (groups === undefined) return;
      const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rawDetails = details;
      const placeholders = [];
      try {
        const re = /\{\{([^{}]+)\}\}/g;
        const seen = new Set();
        let m;
        while ((m = re.exec(details || "")) !== null) {
          const q = String(m[1] || "").trim();
          if (q && !seen.has(q)) {
            seen.add(q);
            placeholders.push(q);
          }
        }
      } catch {}
      for (const q of placeholders) {
        const ans = await vscode.window.showInputBox({
          prompt: q,
          placeHolder: "ระบุคำตอบ",
          ignoreFocusOut: true,
          validateInput: (v) =>
            v && String(v).trim() ? null : "จำเป็นต้องกรอก",
        });
        if (ans === undefined) return;
        const rg = new RegExp(`\\{\\{\\s*${escapeRegExp(q)}\\s*\\}\\}`, "g");
        details = String(details || "").replace(rg, ans);
      }
      if (usePreset) {
        const act = await vscode.window.showQuickPick(
          [
            { label: "อัปเดตพรีเซ็ตเดิม", k: "update" },
            { label: "บันทึกเป็นพรีเซ็ตใหม่", k: "saveas" },
            { label: "ไม่บันทึก", k: "skip" },
          ],
          { placeHolder: "การบันทึกพรีเซ็ต", ignoreFocusOut: true }
        );
        if (act && act.k === "update") {
          const list = getPresets().map((x) =>
            x.id === usePreset.id
              ? {
                  ...x,
                  framework: framework || "",
                  details: rawDetails || "",
                  groups: groups || "",
                  updatedAt: Date.now(),
                }
              : x
          );
          await setPresets(list);
        } else if (act && act.k === "saveas") {
          const name = await vscode.window.showInputBox({
            prompt: "ชื่อพรีเซ็ต",
            ignoreFocusOut: true,
            validateInput: (v) => (v && v.trim() ? null : "จำเป็นต้องกรอก"),
          });
          if (name) {
            const list = getPresets();
            const n = {
              id: uid(),
              name,
              framework: framework || "",
              details: rawDetails || "",
              groups: groups || "",
              updatedAt: Date.now(),
            };
            await setPresets([...list, n]);
          }
        }
      } else {
        const act = await vscode.window.showQuickPick(
          [
            { label: "บันทึกเป็นพรีเซ็ต", k: "save" },
            { label: "ข้าม", k: "skip" },
          ],
          {
            placeHolder: "ต้องการบันทึกเป็นพรีเซ็ตหรือไม่",
            ignoreFocusOut: true,
          }
        );
        if (act && act.k === "save") {
          const name = await vscode.window.showInputBox({
            prompt: "ชื่อพรีเซ็ต",
            ignoreFocusOut: true,
            validateInput: (v) => (v && v.trim() ? null : "จำเป็นต้องกรอก"),
          });
          if (name) {
            const list = getPresets();
            const n = {
              id: uid(),
              name,
              framework: framework || "",
              details: rawDetails || "",
              groups: groups || "",
              updatedAt: Date.now(),
            };
            await setPresets([...list, n]);
          }
        }
      }
      const root =
        vscode.workspace.workspaceFolders &&
        vscode.workspace.workspaceFolders.length
          ? vscode.workspace.workspaceFolders[0].uri
          : undefined;
      if (!root) {
        vscode.window.showErrorMessage("ยังไม่มี Workspace เปิดอยู่");
        return;
      }
      const pickFolder = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        defaultUri: root,
        openLabel: "เลือกโฟลเดอร์ปลายทาง",
      });
      if (!pickFolder || !pickFolder.length) return;
      const outDir = pickFolder[0];
      let basePrefix = "";
      const inputPrefix = await vscode.window.showInputBox({
        prompt: "Prefix Path (เช่น src หรือ src/app หรือเว้นว่าง)",
        placeHolder: "เช่น: src หรือ src/app หรือเว้นว่าง",
        value: "",
        ignoreFocusOut: true,
      });
      if (inputPrefix === undefined) return;
      basePrefix = String(inputPrefix || "")
        .trim()
        .replace(/^[\\/]+/, "")
        .replace(/[\\/]+$/, "");
      const baseDisplay = basePrefix ? `${basePrefix}/` : "";
      const commonPrompt = [
        `เทคโนโลยี/รูปแบบ: ${framework || ""}`,
        `รายละเอียด: ${details || ""}`,
        `กลุ่มหน้าที่: ${groups || ""}`,
        `prefix path: ${basePrefix || "(none)"}`,
      ].join("\n");
      let pathHint = "";
      if (basePrefix) {
        pathHint = `ทุก path ต้องขึ้นต้นด้วย '${basePrefix}/' และเป็น path แบบ relative (ไม่ขึ้นต้นด้วย / และไม่ใช้ alias)`;
      } else {
        try {
          await vscode.workspace.fs.stat(vscode.Uri.joinPath(outDir, "src"));
          pathHint = "หากมีโฟลเดอร์ 'src' ให้พิจารณาขึ้นต้น path ด้วย 'src/'";
        } catch {
          pathHint =
            "หลีกเลี่ยงการใช้ 'src/' เป็น prefix เว้นแต่ต้องการสร้างโฟลเดอร์นี้จริง";
        }
      }
      let cancelled = false;
      let success = false;
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "AI Generate Code",
          cancellable: true,
        },
        async (progress, token) => {
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          progress.report({ message: "ขอรายการไฟล์จาก AI" });
          const client = new OpenAI({ apiKey, baseURL: baseUrl });
          let proposals = [];
          try {
            const resp = await client.chat.completions.create({
              model,
              messages: [
                {
                  role: "system",
                  content:
                    "You output only JSON. No markdown, no fences, no explanations.",
                },
                {
                  role: "user",
                  content: [
                    commonPrompt,
                    pathHint,
                    "จงเสนอรายการไฟล์ที่จะสร้าง เป็นอาเรย์ JSON ของออบเจ็กต์ที่มีเฉพาะ key: name, path",
                    "ทุก path ต้องเป็น relative (ไม่ขึ้นต้นด้วย / และไม่ใช้ alias).",
                    "ตั้งชื่อไฟล์และโครงสร้างโฟลเดอร์ให้เหมาะสมกับงานและเทคโนโลยี.",
                  ].join("\n"),
                },
              ],
            });
            const raw =
              resp &&
              resp.choices &&
              resp.choices[0] &&
              resp.choices[0].message &&
              resp.choices[0].message.content
                ? resp.choices[0].message.content
                : "";
            const text = String(raw || "").trim();
            const data = JSON.parse(text);
            if (!Array.isArray(data)) throw new Error("รูปแบบข้อมูลไม่ถูกต้อง");
            proposals = data.filter((x) => x && x.path && x.name);
          } catch (e) {
            const msg = e && e.message ? e.message : String(e);
            vscode.window.showErrorMessage(
              `ไม่สามารถดึงรายการไฟล์จาก AI: ${msg}`
            );
            return;
          }
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          if (!proposals.length) return;
          const picks = await vscode.window.showQuickPick(
            proposals.map((p) => ({
              label: `${baseDisplay}${p.path}`,
              description: p.name,
              p,
            })),
            {
              canPickMany: true,
              placeHolder: "เลือกไฟล์ที่ต้องการสร้าง",
              ignoreFocusOut: true,
            }
          );
          if (!picks || !picks.length) return;
          let selected = picks.map((x) => ({ name: x.p.name, path: x.p.path }));
          const unique = new Map();
          for (const item of selected) {
            let rel = item.path.replace(/\\/g, "/").replace(/^\/+/, "");
            if (
              basePrefix &&
              (rel === basePrefix || rel.startsWith(`${basePrefix}/`))
            ) {
              rel = rel.slice(basePrefix.length).replace(/^\/+/, "");
            }
            let fullRel = `${baseDisplay}${rel}`.replace(/^\/+/, "");
            let uri = vscode.Uri.joinPath(outDir, fullRel);
            let exists = false;
            try {
              await vscode.workspace.fs.stat(uri);
              exists = true;
            } catch {}
            if (exists) {
              const action = await vscode.window.showWarningMessage(
                `ไฟล์มีอยู่แล้ว: ${fullRel}`,
                { modal: true },
                "Overwrite",
                "Rename",
                "Skip"
              );
              if (action === "Skip" || !action) continue;
              if (action === "Rename") {
                const np = await vscode.window.showInputBox({
                  prompt: "ระบุ path ใหม่",
                  value: fullRel,
                  ignoreFocusOut: true,
                  validateInput: (v) =>
                    v && v.trim() ? null : "จำเป็นต้องกรอก",
                });
                if (!np) continue;
                fullRel = np.replace(/\\/g, "/").replace(/^\/+/, "");
                uri = vscode.Uri.joinPath(outDir, fullRel);
              }
            }
            if (unique.has(fullRel)) {
              const np = await vscode.window.showInputBox({
                prompt: `พบ path ซ้ำ: ${fullRel} ระบุชื่อใหม่`,
                value: fullRel,
                ignoreFocusOut: true,
                validateInput: (v) => (!unique.has(v) ? null : "ยังซ้ำอยู่"),
              });
              if (!np) continue;
              fullRel = np.replace(/\\/g, "/").replace(/^\/+/, "");
              uri = vscode.Uri.joinPath(outDir, fullRel);
            }
            unique.set(fullRel, { name: item.name, path: fullRel });
          }
          selected = Array.from(unique.values());
          if (!selected.length) return;
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          progress.report({ message: "ให้ AI สร้างโค้ดไฟล์" });
          let files = [];
          try {
            const resp2 = await client.chat.completions.create({
              model,
              messages: [
                {
                  role: "system",
                  content:
                    "You output only JSON. No markdown, no fences, no explanations.",
                },
                {
                  role: "user",
                  content: [
                    commonPrompt,
                    "จากรายการไฟล์ด้านล่าง ให้สร้างโค้ดให้ครบทุกไฟล์ ออกรูปแบบเป็นอาเรย์ JSON ของออบเจ็กต์ {name, path, code} เท่านั้น.",
                    "การ import ระหว่างไฟล์ที่สร้างด้วยกัน ต้องใช้ relative path ที่ถูกต้องตามตำแหน่งไฟล์จริง โดยอ้างอิงจาก path ของแต่ละไฟล์.",
                    "ห้ามใช้ path alias เช่น @/* หรือ absolute path เริ่มต้นด้วย /.",
                    "ไฟล์ต้องพร้อมใช้งานได้ทันที.",
                    `รายการไฟล์ (path เหล่านี้คือ relative จากโฟลเดอร์ปลายทาง): ${JSON.stringify(
                      selected
                    )}`,
                  ].join("\n"),
                },
              ],
            });
            const raw2 =
              resp2 &&
              resp2.choices &&
              resp2.choices[0] &&
              resp2.choices[0].message &&
              resp2.choices[0].message.content
                ? resp2.choices[0].message.content
                : "";
            const text2 = String(raw2 || "").trim();
            const data2 = JSON.parse(text2);
            if (!Array.isArray(data2))
              throw new Error("รูปแบบข้อมูลไม่ถูกต้อง");
            files = data2.filter(
              (x) => x && x.path && typeof x.code === "string"
            );
          } catch (e) {
            const msg = e && e.message ? e.message : String(e);
            vscode.window.showErrorMessage(`ไม่สามารถสร้างโค้ดจาก AI: ${msg}`);
            return;
          }
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          progress.report({ message: "กำลังเขียนไฟล์" });
          for (const f of files) {
            const rel = f.path.replace(/\\/g, "/").replace(/^\/+/, "");
            const uri = vscode.Uri.joinPath(outDir, rel);
            const parent = rel.includes("/")
              ? vscode.Uri.joinPath(
                  outDir,
                  rel.substring(0, rel.lastIndexOf("/"))
                )
              : outDir;
            try {
              await vscode.workspace.fs.createDirectory(parent);
            } catch {}
            const enc = Buffer.from(f.code, "utf8");
            await vscode.workspace.fs.writeFile(uri, enc);
          }
          success = true;
        }
      );
      if (cancelled) return;
      if (success) vscode.window.showInformationMessage("สร้างไฟล์เสร็จสิ้น");
    }
  );
};
