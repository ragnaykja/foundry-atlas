import { MODULE_ID, LEGACY_ID, t } from "./common.js";

/*
 * Moving over from the old module id: before it became Wayfinder's Atlas, the module was
 * "atlas-markers", and everything it stored lives under that id. Once, the active GM copies it
 * all to the new id: scene data (markers, cloud fog, peaks, sight range), the tokens' and
 * actors' own reveal ranges and the world settings (incl. templates). Every client copies its
 * own client settings. The old data is only copied, never changed or deleted.
 */

const DONE_WORLD = "legacyMigrated";
const DONE_CLIENT = "legacyClientMigrated";

export function registerMigrationSettings() {
  game.settings.register(MODULE_ID, DONE_WORLD, { scope: "world", config: false, type: Boolean, default: false });
  game.settings.register(MODULE_ID, DONE_CLIENT, { scope: "client", config: false, type: Boolean, default: false });
}

const clone = value => foundry.utils.deepClone(value);

/** Our registered settings of one scope (without the migration markers themselves). */
function ownSettings(scope) {
  return [...game.settings.settings.values()]
    .filter(s => (s.namespace === MODULE_ID) && (s.scope === scope) && ![DONE_WORLD, DONE_CLIENT].includes(s.key));
}

function parseStored(raw) {
  if ( typeof raw !== "string" ) return raw;
  try { return JSON.parse(raw); } catch { return raw; }
}

/** Copy world settings stored under the old id, unless already set under the new one. */
async function migrateWorldSettings() {
  const stored = game.settings.storage.get("world");
  const find = key => stored?.find?.(doc => doc.key === key) ?? stored?.getSetting?.(key);
  let count = 0;
  for ( const setting of ownSettings("world") ) {
    const old = find(`${LEGACY_ID}.${setting.key}`);
    if ( !old || find(`${MODULE_ID}.${setting.key}`) ) continue;
    await game.settings.set(MODULE_ID, setting.key, parseStored(old._source?.value ?? old.value));
    count++;
  }
  return count;
}

/** Copy this client's settings stored under the old id. */
async function migrateClientSettings() {
  if ( game.settings.get(MODULE_ID, DONE_CLIENT) ) return;
  const storage = game.settings.storage.get("client");
  for ( const setting of ownSettings("client") ) {
    const old = storage?.getItem?.(`${LEGACY_ID}.${setting.key}`);
    if ( (old === null) || (old === undefined) || (storage.getItem(`${MODULE_ID}.${setting.key}`) !== null) ) continue;
    await game.settings.set(MODULE_ID, setting.key, parseStored(old));
  }
  await game.settings.set(MODULE_ID, DONE_CLIENT, true);
}

/** Copy scene, token and actor data stored under the old id. */
async function migrateDocuments() {
  let count = 0;
  const sceneUpdates = [];
  for ( const scene of game.scenes ) {
    const legacy = scene.flags?.[LEGACY_ID];
    if ( legacy && !scene.flags?.[MODULE_ID] ) {
      sceneUpdates.push({ _id: scene.id, [`flags.${MODULE_ID}`]: clone(legacy) });
      count++;
    }
    const tokens = scene.tokens
      .filter(tok => tok.flags?.[LEGACY_ID] && !tok.flags?.[MODULE_ID])
      .map(tok => ({ _id: tok.id, [`flags.${MODULE_ID}`]: clone(tok.flags[LEGACY_ID]) }));
    if ( tokens.length ) await scene.updateEmbeddedDocuments("Token", tokens);
  }
  if ( sceneUpdates.length ) await Scene.updateDocuments(sceneUpdates);
  const actorUpdates = game.actors
    .filter(actor => actor.prototypeToken?.flags?.[LEGACY_ID] && !actor.prototypeToken.flags?.[MODULE_ID])
    .map(actor => ({ _id: actor.id, [`prototypeToken.flags.${MODULE_ID}`]: clone(actor.prototypeToken.flags[LEGACY_ID]) }));
  if ( actorUpdates.length ) await Actor.updateDocuments(actorUpdates);
  return count;
}

/** Run on ready: client settings on every client, world data once by the active GM. */
export async function migrateLegacy() {
  try { await migrateClientSettings(); }
  catch(err) { console.error(`${MODULE_ID} | Could not take over client settings from ${LEGACY_ID}`, err); }

  const gm = game.users.activeGM ?? game.users.find(u => u.isGM && u.active);
  if ( !gm?.isSelf || game.settings.get(MODULE_ID, DONE_WORLD) ) return;
  try {
    const settings = await migrateWorldSettings();
    const scenes = await migrateDocuments();
    await game.settings.set(MODULE_ID, DONE_WORLD, true);
    if ( scenes || settings ) ui.notifications.info(t("Migration.Done", { scenes, settings }));
  }
  catch(err) {
    console.error(`${MODULE_ID} | Could not take over data from ${LEGACY_ID}`, err);
    ui.notifications.error(t("Migration.Failed"));
  }
}
