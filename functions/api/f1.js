// TRAVELSPORT V10 - Formule 1 avec Cloudflare KV

const CACHE_KEY = "f1_calendar";
const UPDATE_INTERVAL = 10 * 24 * 60 * 60 * 1000;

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
