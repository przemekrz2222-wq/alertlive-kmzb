const fs = require("fs");
const admin = require("firebase-admin");
const proj4 = require("proj4");

const serviceAccount = require("./serviceAccountKey.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();

const BASE_URL = `https://mapy.geoportal.gov.pl/iMapLite/imlDataService/service/data/clust/get/4028e4e54e6ceb84014e6ced4d1c0000/4028e4e54e6ceb84014e6ced4d230001?bbox=0,0,0,0&s=500&filtr=((%27Status%27%3D%22Nowe%22%2C%22Weryfikacja%22%2C%22Potwierdzone%22%2C%22Potwierdzone%20(przekazane%20poza%20Policj%C4%99)%22)OR((%27Status%27%3D%22Niepotwierdzone%22)AND(%27Data%20modyfikacji%27%3E%3D1777240800000))OR((%27Status%27%3D%22Potwierdzone%20(wyeliminowane)%22)AND(%27Data%20modyfikacji%27%3E%3D1775253600000)))`;

const RESULT_FILE = "kmzb-live-result.json";
const SEEN_FILE = "kmzb-seen.json";

const found = new Map();
const visited = new Set();
const queue = [];

proj4.defs(
  "EPSG:2180",
  "+proj=tmerc +lat_0=0 +lon_0=19 +k=0.9993 +x_0=500000 +y_0=-5300000 +ellps=GRS80 +units=m +no_defs"
);

function convertToWgs84(x, y) {
  const [lng, lat] = proj4("EPSG:2180", "WGS84", [Number(x), Number(y)]);
  return { lat, lng };
}

const KMZB_TO_ALERTLIVE = {
  "Akty wandalizmu": {
    categoryId: 3,
    descPool: [
      "Ktoś niszczy elementy infrastruktury w okolicy.",
      "Zgłoszono akty wandalizmu przy ulicy.",
      "Widziano osoby niszczące mienie.",
      "Ktoś przewraca i uszkadza przedmioty w okolicy.",
      "Zauważono dewastację w pobliżu budynków.",
      "Ktoś niszczy ławki.",
      "W okolicy dochodzi do aktów wandalizmu.",
      "Grupa osób niszczy elementy otoczenia.",
      "Ktoś uszkadza mienie przy ulicy.",
      "Widziano osoby demolujące otoczenie.",
    ],
  },

  "Grupowanie się małoletnich zagrożonych demoralizacją": {
    categoryId: 3,
    descPool: [
      "Grupa młodzieży zachowuje się podejrzanie.",
      "Nieletni gromadzą się i robią zamieszanie.",
      "W okolicy stoi grupa młodych osób.",
      "Młodzież hałasuje i zaczepia ludzi.",
      "Kilka młodych osób zachowuje się agresywnie.",
      "Grupa nieletnich kręci się po okolicy.",
      "Młode osoby robią zamieszanie pod blokiem.",
      "Widziano grupę młodzieży zachowującą się niepokojąco.",
      "Nieletni hałasują i zaczepiają przechodniów.",
      "Duża grupa młodzieży stoi w okolicy.",
    ],
  },

  "Nielegalne rajdy samochodowe": {
    categoryId: 6,
    descPool: [
      "Słychać bardzo szybką jazdę samochodów.",
      "Kierowcy urządzają nielegalne wyścigi.",
      "Auta jeżdżą bardzo szybko po okolicy.",
      "Widziano niebezpieczne rajdy samochodowe.",
      "Samochody driftują po ulicach.",
      "Kierowcy stwarzają zagrożenie na drodze.",
      "Bardzo szybka jazda w pobliżu zabudowań.",
      "Auta ścigają się po ulicy.",
      "Niebezpieczna jazda samochodami w okolicy.",
      "Słychać głośne rajdy i piski opon.",
    ],
  },

  "Spożywanie alkoholu w miejscach niedozwolonych": {
    categoryId: 4,
    descPool: [
      "Nietrzeźwe osoby zaczepiają ludzi w okolicy.",
      "Grupa pijanych osób zachowuje się agresywnie.",
      "Pijane osoby krzyczą i zakłócają porządek.",
      "Nietrzeźwi mężczyźni siedzą pod blokiem i zaczepiają przechodniów.",
      "W okolicy znajdują się agresywnie zachowujące się osoby pod wpływem alkoholu.",
      "Pijane osoby robią zamieszanie przy ulicy.",
      "Nietrzeźwa grupa hałasuje i wzbudza niepokój mieszkańców.",
      "Osoby pod wpływem alkoholu zachowują się niebezpiecznie.",
      "Pijani mężczyźni krzyczą i zaczepiają ludzi.",
      "W okolicy przebywają osoby pod wpływem alkoholu powodujące zagrożenie.",
      "Nietrzeźwe osoby chodzą po jezdni i stwarzają zagrożenie.",
      "Grupa pijanych osób zbiera się przy wejściu do budynku.",
      "Osoby pod wpływem alkoholu zachowują się agresywnie wobec przechodniów.",
      "Pijane osoby siedzą przy placu zabaw i hałasują.",
      "Nietrzeźwi ludzie krzyczą i prowokują konflikty.",
    ],
  },

  "Używanie środków odurzających": {
    categoryId: 4,
    descPool: [
      "Osoby pod wpływem środków odurzających zachowują się agresywnie.",
      "W okolicy widziano osoby mogące zażywać narkotyki.",
      "Podejrzane osoby siedzą i używają środków odurzających.",
      "Osoby pod wpływem narkotyków zaczepiają ludzi.",
      "W pobliżu przebywają osoby zachowujące się nienaturalnie.",
      "Możliwe zażywanie narkotyków przy ławce lub budynku.",
      "Podejrzane osoby pod wpływem substancji kręcą się po okolicy.",
      "Widziano osoby mogące być pod wpływem narkotyków.",
      "Osoby pod wpływem środków odurzających wzbudzają niepokój mieszkańców.",
      "Podejrzane zachowanie osób mogących używać narkotyków.",
      "Kilka osób zachowuje się agresywnie i wygląda na będące pod wpływem.",
      "W okolicy zgłoszono osoby mogące zażywać substancje odurzające.",
      "Osoby pod wpływem narkotyków siedzą przy wejściu do budynku.",
      "Podejrzane osoby zachowują się chaotycznie i agresywnie.",
      "Możliwe używanie środków odurzających w miejscu publicznym.",
    ],
  },

  "Miejsce niebezpiecznej działalności rozrywkowej": {
    categoryId: 6,
    descPool: [
      "Ciągle są tam imprezy i awantury po nocach.",
      "Ludzie regularnie robią tam hałas i burdy.",
      "Wieczorami zbierają się tam agresywne osoby.",
      "Mieszkańcy zgłaszają ciągłe awantury w tym miejscu.",
      "Często dochodzi tam do bójek i krzyków.",
      "To miejsce regularnie powoduje problemy w okolicy.",
      "Po nocach jest tam bardzo niebezpiecznie.",
      "Cały czas zbierają się tam podejrzane osoby.",
      "Wieczorami słychać krzyki i zamieszanie.",
      "Ludzie pod wpływem robią tam awantury.",
      "Regularnie dochodzi tam do zakłócania porządku.",
      "Miejsce od dawna wzbudza niepokój mieszkańców.",
      "W okolicy tego miejsca często są interwencje.",
      "Wieczorami zbiera się tam dużo agresywnych osób.",
      "Ludzie robią tam hałas i zaczepiają innych.",
    ],
  },

  "Wałęsające się bezpańskie psy": {
    categoryId: 6,
    descPool: [
      "Po okolicy biegają bezpańskie psy.",
      "Widziano wałęsające się psy bez właściciela.",
      "Kilka psów biega luzem po okolicy.",
      "Bezpańskie psy chodzą między blokami.",
      "Psy bez opieki biegają przy ulicy.",
      "W okolicy zauważono wałęsające się psy.",
      "Kilka psów chodzi bez właściciela po osiedlu.",
      "Luzem biegające psy widziane przy drodze.",
      "Psy bez smyczy biegają po okolicy.",
      "Zauważono bezpańskie psy kręcące się po okolicy.",
    ],
  },

  "Osoba bezdomna wymagająca pomocy": {
    categoryId: 7,
    descPool: [
      "W okolicy znajduje się osoba wymagająca pomocy.",
      "Zgłoszono osobę bezdomną potrzebującą wsparcia.",
      "Osoba siedzi przy ulicy i może potrzebować pomocy.",
      "Widziano osobę śpiącą w miejscu publicznym.",
      "Osoba wygląda na zagubioną lub potrzebującą wsparcia.",
      "Bezdomna osoba przebywa w okolicy.",
      "Ktoś śpi przy przystanku lub budynku.",
      "Osoba może potrzebować pomocy medycznej lub socjalnej.",
      "Widziano osobę bezdomną w pobliżu budynków.",
      "Osoba długo siedzi w jednym miejscu i wygląda źle.",
    ],
  },

  "Zdarzenia drogowe z udziałem zwierząt leśnych": {
    categoryId: 6,
    descPool: [
      "Uwaga na zwierzęta przy drodze.",
      "W okolicy widziano dzikie zwierzęta przy jezdni.",
      "Możliwe zagrożenie drogowe związane ze zwierzętami.",
      "Zwierzęta mogą przebiegać przez drogę.",
      "Kierowcy zgłaszają zwierzęta przy ulicy.",
      "Dzika zwierzyna zauważona przy drodze.",
      "Zachować ostrożność podczas jazdy.",
      "W pobliżu drogi widziano zwierzęta leśne.",
      "Możliwe wtargnięcie zwierząt na jezdnię.",
      "Uwaga na dzikie zwierzęta w okolicy drogi.",
    ],
  },

  "Miejsca niebezpieczne na wodach": {
    categoryId: 6,
    descPool: [
      "Niebezpieczne miejsce w pobliżu wody.",
      "Zgłoszono niebezpieczny teren przy zbiorniku wodnym.",
      "Uwaga na niebezpieczne miejsce nad wodą.",
      "Mieszkańcy zgłaszają zagrożenie przy wodzie.",
      "Niebezpieczne warunki w pobliżu akwenu.",
      "Zgłoszono ryzykowne miejsce nad wodą.",
      "Brak zabezpieczeń przy wodzie.",
      "Uwaga na niebezpieczny teren przy jeziorze.",
      "Możliwe zagrożenie dla osób przebywających przy wodzie.",
      "Niebezpieczne miejsce przy brzegu.",
    ],
  },

  "Żebractwo": {
    categoryId: 2,
    descPool: [
      "Mężczyzna zaczepia ludzi i nachalnie prosi o pieniądze.",
      "Podejrzana osoba chodzi za przechodniami i ich zaczepia.",
      "Osoba nagabuje ludzi przy sklepie i nie daje spokoju.",
      "Mężczyzna zaczepia kobiety i prosi o pieniądze.",
      "Podejrzana osoba chodzi po okolicy i zatrzymuje przechodniów.",
      "Osoba pod wpływem zaczepia ludzi przy ulicy.",
      "Mężczyzna stoi przy wejściu i nagabuje przechodniów.",
      "Ktoś chodzi między ludźmi i agresywnie prosi o pieniądze.",
      "Osoba zaczepia ludzi przy przystanku i robi zamieszanie.",
      "Podejrzany mężczyzna chodzi za ludźmi i coś mówi.",
      "Osoba zaczepia przechodniów i zachowuje się agresywnie.",
      "Mężczyzna blokuje przejście i prosi o pieniądze.",
      "Podejrzana osoba zatrzymuje ludzi na chodniku.",
      "Ktoś chodzi po okolicy i zaczepia każdego przechodnia.",
      "Osoba uporczywie podchodzi do ludzi i wymusza pieniądze.",
    ],
  },
};

const MAX_DEPTH = 7;
const CONCURRENCY = 20;
const SAVE_EVERY = 50;
const LOOP_DELAY_MS = 2 * 60 * 1000;

let SINCE_MS = Date.now() - 30 * 60 * 1000;
let done = 0;
let active = 0;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function loadSeenIds() {
  try {
    return new Set(JSON.parse(fs.readFileSync(SEEN_FILE, "utf8")));
  } catch {
    return new Set();
  }
}

function saveSeenIds(seenIds) {
  fs.writeFileSync(SEEN_FILE, JSON.stringify([...seenIds], null, 2), "utf8");
}

const seenIds = loadSeenIds();

function buildUrl(bbox) {
  return BASE_URL
    .replace(/bbox=[^&]+/, `bbox=${bbox.join(",")}`)
    .replace(
      /Data%20modyfikacji%27%3E%3D\d+/g,
      `Data%20modyfikacji%27%3E%3D${SINCE_MS}`
    );
}

function bboxKey(bbox) {
  return bbox.map(n => Math.round(n)).join(",");
}

function addToQueue(bbox, depth = 0) {
  const key = bboxKey(bbox);
  if (visited.has(key)) return;

  visited.add(key);
  queue.push({ bbox, depth });
}

function splitBbox(bbox) {
  const [minX, minY, maxX, maxY] = bbox;

  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  return [
    [minX, minY, midX, midY],
    [midX, minY, maxX, midY],
    [minX, midY, midX, maxY],
    [midX, midY, maxX, maxY],
  ];
}

async function saveResult() {
  await fs.promises.writeFile(
    RESULT_FILE,
    JSON.stringify([...found.values()], null, 2),
    "utf8"
  );
}

async function addReportToFirebase(report) {
  if (!report.lat || !report.lng) return;

  const reportId = `kmzb_${report.id}`;

await db.collection("reports").doc(reportId).set({
  id: reportId,

  categoryId: report.alertLive.categoryId,
  desc: report.alertLive.desc,

  lat: Number(report.lat),
  lng: Number(report.lng),

  ts: admin.firestore.Timestamp.now(),

  kmzbCreatedAt:
    report.kmzb.attrs?.["Data utworzenia"] || null,

  kmzbModifiedAt:
    report.kmzb.attrs?.["Data modyfikacji"] || null,

  kmzbEventAt:
    report.kmzb.attrs?.["Data zdarzenia"] || null,

  up: 0,
  down: 0,

  userId: "community",
  photoUrl: null,

  source: "KMZB",
  sourceId: String(report.id),

  kmzbType: report.kmzb.type,
  kmzbStatus: report.kmzb.status,

}, { merge: true });

  console.log("ZAPISANO:", reportId);
}

async function saveReportsToFirebase() {
  let saved = 0;

  for (const report of found.values()) {
    try {
      await addReportToFirebase(report);
      saved++;
    } catch (e) {
      console.log(`\nBłąd zapisu Firebase ${report.id}: ${e.message}`);
    }
  }

  if (saved > 0) {
    console.log(`\nZapisano do Firebase reports: ${saved}`);
  }
}

async function fetchBbox(bbox, depth = 0, attempt = 1) {
  const url = buildUrl(bbox);

  try {
    const res = await fetch(url);

    if (!res.ok) {
      if (attempt < 3) {
        await sleep(300 * attempt);
        return fetchBbox(bbox, depth, attempt + 1);
      }

      console.log(`\nHTTP error: ${res.status} ${bboxKey(bbox)}`);
      return;
    }

    const data = await res.json();

    const features = Array.isArray(data.features) ? data.features : [];
    const clusters = Array.isArray(data.clusters) ? data.clusters : [];

    for (const f of features) {
      const id = f.attributes?.OBJECTID;
      if (!id) continue;

      const typ = f.attributes?.Typ || "BRAK_TYPU";
      const status = f.attributes?.Status || "BRAK_STATUSU";
      const mapping = KMZB_TO_ALERTLIVE[typ];

      if (!mapping) continue;

      const alertCategoryId = mapping.categoryId;

      const randomDesc =
        mapping.descPool[
          Math.floor(Math.random() * mapping.descPool.length)
        ];

      const eventTime = Number(f.attributes?.["Data zdarzenia"]);
      const newestTime = eventTime || 0;
      const sid = String(id);

      if (newestTime >= SINCE_MS && !seenIds.has(sid)) {
        seenIds.add(sid);

const x = f.geometry?.x;
const y = f.geometry?.y;

const gps = x && y ? convertToWgs84(x, y) : { lat: null, lng: null };

found.set(sid, {
  id: sid,

  lat: gps.lat,
  lng: gps.lng,

          kmzb: {
            type: typ,
            status,
            attrs: f.attributes,
          },

          alertLive: {
            categoryId: alertCategoryId,
            desc: randomDesc,
            ts: newestTime,
          },
        });
      }
    }

    if (clusters.length > 0 && depth < MAX_DEPTH) {
      for (const smallBox of splitBbox(bbox)) {
        addToQueue(smallBox, depth + 1);
      }
    }
  } catch (e) {
    if (attempt < 3) {
      await sleep(300 * attempt);
      return fetchBbox(bbox, depth, attempt + 1);
    }

    console.log(`\nBłąd: ${e.message} ${bboxKey(bbox)}`);
  }
}

async function worker() {
  while (true) {
    const item = queue.shift();

    if (!item) {
      if (active === 0) break;
      await sleep(50);
      continue;
    }

    active++;

    try {
      await fetchBbox(item.bbox, item.depth);
    } finally {
      active--;
      done++;

      process.stdout.write(
        `\rLIVE | Sprawdzono: ${done} | Kolejka: ${queue.length} | Nowe: ${found.size}      `
      );

      if (done % SAVE_EVERY === 0) {
        await saveResult();
        saveSeenIds(seenIds);
      }
    }
  }
}

async function main() {
  SINCE_MS = Date.now() - 30 * 60 * 1000;

  found.clear();
  visited.clear();
  queue.length = 0;
  done = 0;
  active = 0;

  console.log("");
  console.log("Start LIVE KMZB");

  const START_X = 130000;
  const START_Y = 120000;
  const END_X = 900000;
  const END_Y = 800000;
  const STEP = 150000;

  for (let x = START_X; x < END_X; x += STEP) {
    for (let y = START_Y; y < END_Y; y += STEP) {
      addToQueue([
        x,
        y,
        Math.min(x + STEP, END_X),
        Math.min(y + STEP, END_Y),
      ]);
    }
  }

  await Promise.all(
    Array.from({ length: CONCURRENCY }, () => worker())
  );

  await saveResult();
  saveSeenIds(seenIds);

  console.log("");

  if (found.size > 0) {
    console.log(`🚨 AKTUALIZACJA LIVE (${found.size})`);

    for (const report of found.values()) {
      console.log(`• [${report.alertLive.categoryId}] ${report.kmzb.type}`);
    }

    await saveReportsToFirebase();
  } else {
    console.log("Brak nowych zgłoszeń.");
  }
}

async function liveLoop() {
  while (true) {
    try {
      await main();
    } catch (e) {
      console.error("\nBłąd pętli:", e);
    }

    console.log("");
    console.log("Kolejny skan za 2 minuty...");
    console.log("");

    await sleep(LOOP_DELAY_MS);
  }
}

liveLoop();