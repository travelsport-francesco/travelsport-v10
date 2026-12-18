// TRAVELSPORT V9 - Calendrier Formule 1 automatique

export default async function () {
  try {
    const year = new Date().getUTCFullYear();

    const races = [];

    // Saison actuelle et saison suivante
    for (const season of [year, year + 1]) {
      const url =
        `https://api.jolpi.ca/ergast/f1/${season}/races/?limit=100`;

      const response = await fetch(url);

      if (!response.ok) {
        continue;
      }

      const data = await response.json();

      const calendar = data.MRData?.RaceTable?.Races || [];

      for (const race of calendar) {
        const utcDate = race.date + "T" +
          (race.time || "00:00:00Z");

        if (new Date(utcDate).getTime() < Date.now()) {
          continue;
        }

        races.push({
          season: race.season,
          round: race.round,
          name: race.raceName,
          circuit: race.Circuit?.circuitName || "",
          country: race.Circuit?.Location?.country || "",
          city: race.Circuit?.Location?.locality || "",
          utcDate: utcDate
        });
      }
    }

    races.sort(
      (a, b) => new Date(a.utcDate) - new Date(b.utcDate)
    );

    return Response.json(
      { races },
      {
        headers: {
          "Cache-Control": "public, max-age=900, s-maxage=3600"
        }
      }
    );

  } catch (error) {
    return Response.json(
      { error: "Calendrier F1 indisponible." },
      { status: 502 }
    );
  }
}
