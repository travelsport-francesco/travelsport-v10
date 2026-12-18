// TRAVELSPORT V10 - Formule 1 avec Cloudflare KV

const CACHE_KEY = "f1_calendar";
const UPDATE_INTERVAL = 10 * 24 * 60 * 60 * 1000;
const official2027 = [
  ["Bahrain Grand Prix","2027-03-14","Sakhir","Sakhir","Bahrain"],
  ["Saudi Arabian Grand Prix","2027-03-21","Jeddah","Jeddah","Saudi Arabia"],
  ["Australian Grand Prix","2027-04-04","Albert Park","Melbourne","Australia"],
  ["Japanese Grand Prix","2027-04-11","Suzuka","Suzuka","Japan"],
  ["Chinese Grand Prix","2027-04-18","Shanghai International Circuit","Shanghai","China"],
  ["Miami Grand Prix","2027-05-02","Miami International Autodrome","Miami","United States"],
  ["Canadian Grand Prix","2027-05-23","Circuit Gilles-Villeneuve","Montreal","Canada"],
  ["Monaco Grand Prix","2027-06-06","Circuit de Monaco","Monte Carlo","Monaco"],
  ["Portuguese Grand Prix","2027-06-20","Autodromo Internacional do Algarve","Portimao","Portugal"],
  ["British Grand Prix","2027-07-04","Silverstone Circuit","Silverstone","United Kingdom"],
  ["Austrian Grand Prix","2027-07-11","Red Bull Ring","Spielberg","Austria"],
  ["Belgian Grand Prix","2027-07-25","Circuit de Spa-Francorchamps","Stavelot","Belgium"],
  ["Hungarian Grand Prix","2027-08-01","Hungaroring","Budapest","Hungary"],
  ["Italian Grand Prix","2027-09-05","Autodromo Nazionale Monza","Monza","Italy"],
  ["Spanish Grand Prix","2027-09-12","Madring","Madrid","Spain"],
  ["Azerbaijan Grand Prix","2027-09-26","Baku City Circuit","Baku","Azerbaijan"],
  ["Turkish Grand Prix","2027-10-03","Istanbul Park","Istanbul","Türkiye"],
  ["Singapore Grand Prix","2027-10-10","Marina Bay Street Circuit","Singapore","Singapore"],
  ["United States Grand Prix","2027-10-24","Circuit of The Americas","Austin","United States"],
  ["Mexico City Grand Prix","2027-10-31","Autodromo Hermanos Rodriguez","Mexico City","Mexico"],
  ["Sao Paulo Grand Prix","2027-11-07","Autodromo Jose Carlos Pace","Sao Paulo","Brazil"],
  ["Las Vegas Grand Prix","2027-11-20","Las Vegas Strip Circuit","Las Vegas","United States"],
  ["Qatar Grand Prix","2027-12-05","Lusail International Circuit","Lusail","Qatar"],
  ["Abu Dhabi Grand Prix","2027-12-12","Yas Marina Circuit","Abu Dhabi","United Arab Emirates"]
];

export async function onRequest(context) {
  const kv = context.env.F1_CACHE;

  if (!kv) {
    console.error("Liaison F1_CACHE introuvable");
    return Response.json(
      { error: "Stockage F1 non configure.", races: [] },
      { status: 503 }
    );
  }

  const now = Date.now();
  let saved = null;

  try {
    saved = await kv.get(CACHE_KEY, "json");
  } catch (error) {
    console.error("Lecture KV :", error);
  }

  // Retourner les donnees recentes
  if (
    saved &&
    Array.isArray(saved.races) &&
    now - saved.updatedAt < UPDATE_INTERVAL
  ) {
    return Response.json({ races: saved.races });
  }

  try {
    const year = new Date().getUTCFullYear();
    const races = [];

    for (const season of [year, year + 1]) {
      const url =
        `https://api.jolpi.ca/ergast/f1/${season}/races/?limit=100`;

      const response = await fetch(url, {
        headers: { Accept: "application/json" }
      });

      if (!response.ok) {
        throw new Error(`API F1 : HTTP ${response.status}`);
      }

      const data = await response.json();
      const calendar = data.MRData?.RaceTable?.Races || [];

      for (const race of calendar) {
        if (!race.date) continue;

        const utcDate =
          race.date + "T" + (race.time || "00:00:00Z");

        const timestamp = Date.parse(utcDate);

        if (!Number.isFinite(timestamp) || timestamp < now) {
          continue;
        }

        races.push({
          season: race.season,
          round: race.round,
          name: race.raceName,
          circuit: race.Circuit?.circuitName || "",
          country: race.Circuit?.Location?.country || "",
          city: race.Circuit?.Location?.locality || "",
          utcDate
        });
      }
    }

    // Compléter les manches 2027 absentes de la source avec le calendrier officiel FIA/F1.
    const existing2027Rounds = new Set(races.filter(race => String(race.season) === "2027").map(race => Number(race.round)));
    for (let i = 0; i < official2027.length; i++) {
      const round = i + 1;
      if (existing2027Rounds.has(round)) continue;
      const [name, date, circuit, city, country] = official2027[i];
      const utcDate = date + "T12:00:00Z";
      if (Date.parse(utcDate) >= now) races.push({ season: "2027", round: String(round), name, circuit, city, country, utcDate });
    }

    races.sort(
      (a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate)
    );

    if (races.length === 0) {
      throw new Error("Aucune course future disponible");
    }

    await kv.put(
      CACHE_KEY,
      JSON.stringify({
        updatedAt: now,
        races
      })
    );

    return Response.json({ races });

  } catch (error) {
    console.error("ERREUR F1 TRAVELSPORT V10:", error);

    // Conserver les dernieres donnees disponibles
    if (saved && Array.isArray(saved.races)) {
      return Response.json({
        races: saved.races.filter(
          race => Date.parse(race.utcDate) >= now
        ),
        cached: true
      });
    }

    return Response.json(
      {
        error: "Calendrier F1 temporairement indisponible.",
        races: []
      },
      { status: 503 }
    );
  }
}
