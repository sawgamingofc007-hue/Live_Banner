import fs from 'fs';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

const SERVER = "https://dl.dir.freefiremobile.com";
const CONFIG_PATH = "/common/Local/IND/config/";
const SPLASH_PATH = "/common/Local/BD/Splashanno/";

const REGIONS = ['IND', 'BD', 'SG', 'PK', 'EU', 'NA'];
const SPLASH_REGIONS = ['SG', 'IND', 'BD', 'EU', 'PK'];
const SUFFIXES = ["en.jpg", "en.png", "ru.jpg"];
const DATE_CODES = [
  "26D01", "26D02", "26D03", "26D04", "26D05",
  "26D06", "26D07", "26D08", "26D09", "26D10",
  "26D11", "26D12", "26D13", "26D14", "26D15"
];
const EVENT_CODES = [
  "TW1", "TW2", "TW3", "TW4", "TW5", "TW6",
  "WV1", "WV2", "WV3", "WV4",
  "FW1", "FW2", "FW3", "FW4",
  "MocoStore", "MocoStore1", "MocoStore2", "MocoStore3",
  "TT1", "TT2", "OT1", "OT2", "OT3"
];

const MAX_CONCURRENT = 60;
const keywords = JSON.parse(fs.readFileSync('./keywords.json', 'utf8'));
const foundList = JSON.parse(fs.readFileSync('./found.json', 'utf8'));
const foundSet = new Set(foundList);
const sentPrimaryGroups = new Set();
const groupAssetsMap = new Map();
let newFindsCount = 0;

function getAssetGroupKey(task) {
  const kwTag = task.matchedKeyword || task.kw || 'GEN';
  const dateTag = task.matchedDate || task.pre || 'STATIC';
  return `${kwTag}__${dateTag}__${task.type}`;
}

function recordAssetInGroup(task) {
  const groupKey = getAssetGroupKey(task);
  if (!groupAssetsMap.has(groupKey)) {
    groupAssetsMap.set(groupKey, []);
  }
  const list = groupAssetsMap.get(groupKey);
  if (!list.some(item => item.url === task.url)) {
    list.push(task);
  }
  return groupKey;
}

function formatRelatedLinks(groupKey, primaryUrl) {
  const list = groupAssetsMap.get(groupKey) || [];
  const related = list.filter(item => item.url !== primaryUrl);
  if (related.length === 0) return '';

  const lines = related.slice(0, 15).map(item => `• [${item.fname}](${item.url})`);
  const extraCount = related.length > 15 ? `\n• _(+${related.length - 15} more links in found.json)_` : '';
  return `\n\n🔗 *Related Links:*\n${lines.join('\n')}${extraCount}`;
}

async function sendTelegramAlert(task, groupKey) {
  if (!BOT_TOKEN || !CHAT_ID) return;

  const relatedSection = formatRelatedLinks(groupKey, task.url);
  const caption =
    `🔥 *NEW BANNER LIVE!*\n\n` +
    `📌 *Type:* ${task.type}\n` +
    `🏷️ *Tag:* ${task.pre} (${task.grp})\n` +
    `📄 *File:* \`${task.fname}\`\n` +
    `🔗 [Primary HD Link](${task.url})` +
    relatedSection;

  try {
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: CHAT_ID,
        photo: task.url,
        caption,
        parse_mode: 'Markdown'
      })
    });
    if (!res.ok) throw new Error('Photo send failed');
  } catch {
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: CHAT_ID,
        text: caption,
        parse_mode: 'Markdown'
      })
    });
  }
}

async function checkUrl(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { method: 'HEAD', signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function buildInitialTasks() {
  const tasks = [];
  for (const kw of keywords) {
    // 1. SPLASH
    for (const suf of SUFFIXES) {
      tasks.push({ url: `${SERVER}${SPLASH_PATH}1750x1070_${kw}_${suf}`, grp: 'SPLASH', type: 'SPLASH', pre: 'PRIORITY', fname: `1750x1070_${kw}_${suf}`, kw });
      tasks.push({ url: `${SERVER}${CONFIG_PATH}${kw}SG_1400x700_${suf}`, grp: 'SPLASH', type: 'SPLASH', pre: 'SG', fname: `${kw}SG_1400x700_${suf}`, kw });
    }
    for (const sReg of SPLASH_REGIONS) {
      for (const suf of SUFFIXES) {
        tasks.push({ url: `${SERVER}${SPLASH_PATH}1750x1070_${kw}_${sReg}_${suf}`, grp: sReg, type: 'SPLASH', pre: sReg, fname: `1750x1070_${kw}_${sReg}_${suf}`, kw });
        tasks.push({ url: `${SERVER}${SPLASH_PATH}1750x1070_${kw}${sReg}_${suf}`, grp: sReg, type: 'SPLASH', pre: sReg, fname: `1750x1070_${kw}${sReg}_${suf}`, kw });
      }
    }

    // 2. TOPUP & TT STATIC
    for (const suf of SUFFIXES) {
      tasks.push({ url: `${SERVER}${CONFIG_PATH}${kw}TopUp_${suf}`, grp: 'TOPUP', type: 'TOP UP', pre: 'PRIORITY', fname: `${kw}TopUp_${suf}`, kw });
      tasks.push({ url: `${SERVER}${CONFIG_PATH}${kw}_${suf}`, grp: 'TOPUP', type: 'TOP UP', pre: 'PRIORITY', fname: `${kw}_${suf}`, kw });
      tasks.push({ url: `${SERVER}${CONFIG_PATH}${kw}TopupSG_${suf}`, grp: 'SG', type: 'TOP UP', pre: 'SG', fname: `${kw}TopupSG_${suf}`, kw });
      tasks.push({ url: `${SERVER}${CONFIG_PATH}${kw}TopupSG_LobbyIcon_${suf}`, grp: 'SG', type: 'TOP UP ICON', pre: 'SG', fname: `${kw}TopupSG_LobbyIcon_${suf}`, kw });
      tasks.push({ url: `${SERVER}${CONFIG_PATH}${kw}TopupSG_SmallBanner_${suf}`, grp: 'SG', type: 'TOP UP BANNER', pre: 'SG', fname: `${kw}TopupSG_SmallBanner_${suf}`, kw });
      tasks.push({ url: `${SERVER}${CONFIG_PATH}1500x750_${kw}_${suf}`, grp: 'IND', type: 'TT BANNER', pre: 'STATIC', fname: `1500x750_${kw}_${suf}`, kw });
      tasks.push({ url: `${SERVER}${CONFIG_PATH}540x108_${kw}_${suf}`, grp: 'IND', type: 'TT BAR', pre: 'STATIC', fname: `540x108_${kw}_${suf}`, kw });
      tasks.push({ url: `${SERVER}${CONFIG_PATH}512x182_${kw}_${suf}`, grp: 'IND', type: 'TT ICON', pre: 'STATIC', fname: `512x182_${kw}_${suf}`, kw });
      tasks.push({ url: `${SERVER}${CONFIG_PATH}${kw}_256x107_${suf}`, grp: 'STORE', type: 'STORE BANNER', pre: 'STORE', fname: `${kw}_256x107_${suf}`, kw });
      tasks.push({ url: `${SERVER}${CONFIG_PATH}${kw}SG_256x107_${suf}`, grp: 'STORE', type: 'STORE BANNER', pre: 'SG', fname: `${kw}SG_256x107_${suf}`, kw });

      for (const dc of DATE_CODES) {
        tasks.push({ url: `${SERVER}${CONFIG_PATH}252x256_${kw}TopUp_${dc}_${suf}`, grp: 'TOPUP', type: 'TOP UP', pre: dc, fname: `252x256_${kw}TopUp_${dc}_${suf}`, kw, matchedDate: dc, matchedKeyword: kw });
        tasks.push({ url: `${SERVER}${CONFIG_PATH}252x256_${kw}_${dc}_${suf}`, grp: 'TOPUP', type: 'TOP UP', pre: dc, fname: `252x256_${kw}_${dc}_${suf}`, kw, matchedDate: dc, matchedKeyword: kw });
      }
    }

    // 3. STORE DATES & PHASE-1 TAB SCOUT
    for (const dc of DATE_CODES) {
      for (const reg of REGIONS) {
        for (const suf of SUFFIXES) {
          tasks.push({ url: `${SERVER}${CONFIG_PATH}252x256_${kw}_${dc}_${reg}_${suf}`, grp: 'STORE', type: 'STORE 252x256', pre: dc, fname: `252x256_${kw}_${dc}_${reg}_${suf}`, kw, matchedDate: dc, matchedKeyword: kw });
          tasks.push({ url: `${SERVER}${CONFIG_PATH}1500x750_${kw}_${dc}_${reg}_${suf}`, grp: 'STORE', type: 'STORE 1500x750', pre: dc, fname: `1500x750_${kw}_${dc}_${reg}_${suf}`, kw, matchedDate: dc, matchedKeyword: kw });
        }
      }
      for (const ec of EVENT_CODES) {
        for (const reg of REGIONS) {
          for (const suf of SUFFIXES) {
            const fname = `${dc}_${ec}_${kw}_Tab_${reg}_${suf}`;
            tasks.push({
              url: `${SERVER}${CONFIG_PATH}${fname}`,
              grp: reg,
              type: ec.startsWith('OT') ? 'ROYALE TAB' : 'EVENT TAB',
              pre: `${dc}_${ec}`,
              fname,
              kw,
              matchedDate: dc,
              matchedKeyword: kw
            });
          }
        }
      }
    }
  }
  return tasks;
}

function buildUnlockedTasks(dc, kw) {
  const unlocked = [];
  for (const ec of EVENT_CODES) {
    for (const r of REGIONS) {
      for (const s of SUFFIXES) {
        const add = (label, type) => {
          const fname = `${dc}_${ec}_${kw}_${label}_${r}_${s}`;
          unlocked.push({
            url: `${SERVER}${CONFIG_PATH}${fname}`,
            grp: r,
            type,
            pre: `${dc}_${ec}`,
            fname,
            kw,
            matchedDate: dc,
            matchedKeyword: kw
          });
        };
        add('Poster', ec.startsWith('OT') ? 'ROYALE POSTER' : 'EVENT POSTER');
        if (ec.startsWith('OT') || ec.startsWith('TW') || ec.startsWith('WV') || ec.startsWith('FW')) add('LobbyBG', 'LOBBY BG');
        if (ec.startsWith('TW')) { add('WheelBG', 'WHEEL BG'); add('Title', 'TITLE'); }
        if (ec.startsWith('WV')) { add('Title', 'STEPUP TITLE'); add('DoubleWheelBG', 'DOUBLE WHEEL BG'); }
        if (ec.startsWith('TT')) { add('LobbyBubble', 'TT BUBBLE'); add('Title', 'TT TITLE'); }
      }
    }
  }
  return unlocked;
}

async function runScanner() {
  const queue = buildInitialTasks();
  const seen = new Set(queue.map(t => t.url));
  const unlockedDates = new Set();

  console.log(`Scanning ${keywords.length} keywords (${queue.length} initial URLs)...`);

  async function worker() {
    while (queue.length > 0) {
      const task = queue.shift();
      if (!task || foundSet.has(task.url)) continue;

      const exists = await checkUrl(task.url);
      if (exists) {
        foundSet.add(task.url);
        newFindsCount++;
        console.log(`FOUND: ${task.fname}`);

        const groupKey = recordAssetInGroup(task);
        const alreadySentPrimary = sentPrimaryGroups.has(groupKey);

        if (!alreadySentPrimary) {
          sentPrimaryGroups.add(groupKey);
          await sendTelegramAlert(task, groupKey);
        }

        if (task.matchedDate && task.matchedKeyword) {
          const lockKey = `${task.matchedDate}_${task.matchedKeyword}`;
          if (!unlockedDates.has(lockKey)) {
            unlockedDates.add(lockKey);
            for (const extra of buildUnlockedTasks(task.matchedDate, task.matchedKeyword)) {
              if (!seen.has(extra.url) && !foundSet.has(extra.url)) {
                seen.add(extra.url);
                queue.unshift(extra);
              }
            }
          }
        }
      }
    }
  }

  await Promise.all(Array.from({ length: MAX_CONCURRENT }, worker));

  if (newFindsCount > 0) {
    fs.writeFileSync('./found.json', JSON.stringify(Array.from(foundSet), null, 2));
    console.log(`Saved ${newFindsCount} new assets to found.json`);
  } else {
    console.log('Scan complete. No new assets found.');
  }
}

runScanner();
