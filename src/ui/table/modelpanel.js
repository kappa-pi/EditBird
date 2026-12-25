/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The saved table models: save this table, insert, rename, delete. models.js keeps the list.

import { msg } from "../shared/i18n.js";
import { button, group, h, row } from "./dom.js";
import { FAULT_KEYS } from "./controls.js";
import { STORE, readModels, removeModel, renameModel, saveModel, skippedModels } from "./models.js";

const REFUSED = Object.freeze({
  name: "tableWinModelName", exists: "tableWinModelExists", full: "tableWinModelFull",
  font: "tableWinModelFont", width: "tableWinModelWidth", table: "tableWinModelBad",
  other: "tableWinModelBad", gone: "tableWinModelGone",
});

// api: { table() -> the table of the copy, measured(), insert(model), say(key), ask(question,
// choices), changed(list) }
export function createModelPanel(api) {
  let models = [];
  const select = h("select", { "id": "models", "size": "4", "data-i18n-title": "tableWinModels" });
  const name = h("input", { "id": "model-name", "type": "text", "class": "name", "maxlength": "100",
    "autocomplete": "off", "data-i18n-title": "tableWinModelNameField" });
  const withText = h("input", { "id": "model-text", "type": "checkbox" });
  const skipped = h("p", { "class": "hint", "id": "models-skipped", "hidden": "" });
  const found = () => models.find((m) => m.id === select.value);

  // Reads, changes and stores the list in one go, and one window after the other: nothing that
  // another window did meanwhile is lost. null: the storage did not work.
  async function change(work) {
    const once = async () => {
      const value = (await browser.storage.local.get(STORE))[STORE];
      const result = work(value);
      if (result.ok) await browser.storage.local.set({ [STORE]: result.value });
      return result;
    };
    try {
      const { locks } = window.navigator;
      return await (locks ? locks.request(STORE, once) : once());
    } catch (error) {
      console.error(error);
      api.say("tableWinStoreFailed");
      return null;
    }
  }

  async function keep(result, done) {
    if (!result) return;
    load(result.value, result.id);
    api.say(result.ok ? done : REFUSED[result.reason] ?? "tableWinModelBad");
  }

  async function save() {
    const table = api.table();
    if (!table) return;
    const options = { text: withText.checked, measured: api.measured() };
    const own = name.value;
    let result = await change((value) => saveModel(value, own, table, options));
    // Asked again when another window put a new table under this name meanwhile.
    while (result?.reason === "exists") {
      const { id } = result;
      const yes = await api.ask("tableWinModelReplace", [["tableWinReplace", true],
        ["tableWinKeepIt", false]], false);
      if (!yes) {
        load(result.value);
        return;
      }
      result = await change((value) => saveModel(value, own, table, { ...options, replace: id }));
    }
    await keep(result, "tableWinModelSaved");
  }

  const insert = button("tableWinModelInsert", () => found() && api.insert(found().model));
  const rename = button("tableWinModelRename", async () => {
    const [id, to] = [select.value, name.value];
    await keep(await change((value) => renameModel(value, id, to)), "tableWinModelSaved");
  });
  const remove = button("tableWinModelDelete", async () => {
    const one = found();
    if (!one) return;
    const yes = await api.ask("tableWinModelConfirmDelete", [["tableWinDeleteIt", true],
      ["tableWinKeepIt", false]], false);
    if (yes) await keep(await change((value) => removeModel(value, one.id)), "tableWinModelDeleted");
  });

  function buttons() {
    const one = found();
    insert.disabled = !one || Boolean(one.fault);
    rename.disabled = !one;
    remove.disabled = !one;
  }
  select.addEventListener("change", () => {
    name.value = found()?.name ?? "";
    const fault = found()?.fault;
    if (fault) api.say(FAULT_KEYS[fault]);
    buttons();
  });
  select.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && found() && !found().fault) {
      event.preventDefault();
      event.stopPropagation();
      api.insert(found().model);
    }
  });
  name.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    save();
  });

  // value: what is stored. chosen: the entry to select.
  function load(value, chosen = null) {
    const id = chosen ?? select.value;
    models = readModels(value);
    select.replaceChildren(...models.map((m) => h("option", { "value": m.id },
      m.fault ? `${m.name} (${msg("tableWinModelUnusable")})` : m.name)));
    select.value = models.some((m) => m.id === id) ? id : "";
    const left = skippedModels(value);
    skipped.hidden = left === 0;
    skipped.textContent = left === 0 ? "" : msg("tableWinModelsSkipped", left);
    buttons();
    api.changed(models);
  }

  const element = group("tableWinModels", select, skipped,
    h("div", { "class": "row" },
      h("label", { "for": "model-name", "data-i18n": "tableWinModelNameField" }), name,
      withText, h("label", { "for": "model-text", "data-i18n": "tableWinModelWithText" })),
    row("tableWinModels", [button("tableWinModelSave", save), insert, rename, remove]));

  return {
    element,
    load,
    refresh: buttons,
  };
}
