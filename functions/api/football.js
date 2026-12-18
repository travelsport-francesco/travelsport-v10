// TRAVELSPORT V9 - Football Cloudflare

const codes = ["FL1", "PL", "PD", "SA", "BL1", "CL"];

export async function onRequest(context) {

  const token = context.env.FOOTBALL_DATA_TOKEN;

  if (!token) {
    return Response.json(
      { error: "Clé API football non configurée." },
      { status: 503 }
    );
  }

  const matches = [];
  const unavailable = [];

  for (const code of codes) {
    try {
      const response = await fetch(
        `https://api.football-data.org/v4/competitions/${code}/matches?status=SCHEDULED`,
        {
          headers: {
            "X-Auth-Token": token
          }
        }
      );

      if (!response.ok) {
        unavailable.push(`${code} : HTTP ${response.status}`);
        continue;
      }

      const data = await response.json();

      for (const match of data.matches || []) {
        if (!match.utcDate) continue;

        matches.push({
          competition: code,
          home: match.homeTeam?.name || "Équipe à confirmer",
          away: match.awayTeam?.name || "Équipe à confirmer",
          utcDate: match.utcDate
        });
      }

    } catch (error) {
      unavailable.push(`${code} : connexion impossible`);
    }
  }

  matches.sort(
    (a, b) => new Date(a.utcDate) - new Date(b.utcDate)
  );

  if (!matches.length && unavailable.length === codes.length) {
    return Response.json(
      { error: "Aucun championnat accessible : " + unavailable.join(", ") },
      { status: 502 }
    );
  }

  return Response.json(
    {
      matches,
      unavailable,
      warning: unavailable.length
        ? "Championnats indisponibles : " + unavailable.join(", ")
        : null
    },
    {
      headers: {
        "Cache-Control": "public, max-age=900"
      }
    }
  );
}
