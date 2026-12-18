// TRAVELSPORT V9 - Football Cloudflare

const competitions = ["2015", "2021", "2014", "2019", "2002", "2001"];
const codesById = { "2015": "FL1", "2021": "PL", "2014": "PD", "2019": "SA", "2002": "BL1", "2001": "CL" };

export async function onRequest(context) {
  const token = context.env.FOOTBALL_DATA_TOKEN;
  if (!token) {
    return Response.json({ error: "Clé API football non configurée." }, { status: 503 });
  }

  const cache = caches.default;
  const cacheKey = new Request(new URL("/__travelsport_cache/football-v5", context.request.url).toString());
  try {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  } catch (error) {}

  try {
    const today = new Date();
    const dateFrom = today.toISOString().slice(0, 10);
    const future = new Date(today);
    future.setUTCDate(future.getUTCDate() + 9);
    const dateTo = future.toISOString().slice(0, 10);
    const url = "https://api.football-data.org/v4/matches?competitions=" +
      encodeURIComponent(competitions.join(",")) + "&status=SCHEDULED&dateFrom=" +
      dateFrom + "&dateTo=" + dateTo;
    const response = await fetch(url, {
      headers: { "X-Auth-Token": token }
    });

    if (!response.ok) {
      const retryAfter = response.headers.get("Retry-After");
      const providerDetails = (await response.text()).slice(0, 500);
      const message = response.status === 429
        ? "La limite de requêtes de l'API football est temporairement atteinte. Réessaie dans quelques minutes."
        : "Le fournisseur de données football a répondu HTTP " + response.status + ". Détail : " + providerDetails;
      return Response.json({ error: message, retryAfter }, {
        status: response.status === 429 ? 503 : response.status
      });
    }

    const data = await response.json();

    // Les fiches équipes contiennent le stade habituel (venue).
    // Cette liste est mise en cache 24 h pour limiter les appels API.
    let teamVenues = {};
    try {
      const teamsCacheKey = new Request(new URL("/__travelsport_cache/football-teams-v1", context.request.url).toString());
      let teamsResponse = await cache.match(teamsCacheKey);
      if (!teamsResponse) {
        const teamsApiResponse = await fetch("https://api.football-data.org/v4/teams?limit=500", {
          headers: { "X-Auth-Token": token }
        });
        if (teamsApiResponse.ok) {
          const teamsPayload = await teamsApiResponse.text();
          teamsResponse = new Response(teamsPayload, {
            headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=86400" }
          });
          context.waitUntil(cache.put(teamsCacheKey, teamsResponse.clone()));
        }
      }
      if (teamsResponse) {
        const teamsData = await teamsResponse.json();
        for (const team of teamsData.teams || []) {
          if (team.id && team.venue) teamVenues[String(team.id)] = team.venue;
        }
      }
    } catch (error) {
      console.error("Récupération des stades des équipes :", error);
    }

    const matches = (data.matches || []).filter(match => match.utcDate).map(match => ({
      competition: match.competition?.code || codesById[String(match.competition?.id)] || "",
      home: match.homeTeam?.name || "Équipe à confirmer",
      away: match.awayTeam?.name || "Équipe à confirmer",
      utcDate: match.utcDate,
      venue: match.venue || teamVenues[String(match.homeTeam?.id)] || "",
      city: "",
      country: match.area?.name || ""
    }));
    matches.sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));

    const result = Response.json(
      { matches, unavailable: [], warning: null },
      { headers: { "Cache-Control": "public, max-age=600" } }
    );
    try {
      context.waitUntil(cache.put(cacheKey, result.clone()));
    } catch (error) {}
    return result;
  } catch (error) {
    return Response.json(
      { error: "Impossible de joindre le fournisseur de données football. Réessaie dans quelques minutes." },
      { status: 502 }
    );
  }
}
