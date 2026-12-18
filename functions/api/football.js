// TRAVELSPORT V9 - Football Cloudflare

const competitions = ["2015", "2021", "2014", "2019", "2002", "2001"];
const codesById = { "2015": "FL1", "2021": "PL", "2014": "PD", "2019": "SA", "2002": "BL1", "2001": "CL" };

export async function onRequest(context) {
  const kv = context.env.F1_CACHE;
  if (!kv) {
    return Response.json({ error: "Stockage des calendriers non configuré." }, { status: 503 });
  }

  const now = Date.now();
  const cacheKey = "football_calendar_venues_v3";
  let saved = null;
  try {
    saved = await kv.get(cacheKey, "json");
  } catch (error) {
    console.error("Lecture du calendrier football :", error);
  }

  if (saved && Array.isArray(saved.matches) && now - saved.updatedAt < 10 * 24 * 60 * 60 * 1000) {
    return Response.json({ matches: saved.matches, cached: true });
  }

  const token = context.env.FOOTBALL_DATA_TOKEN;
  if (!token) {
    if (saved && Array.isArray(saved.matches)) {
      return Response.json({ matches: saved.matches, cached: true, warning: "Clé API indisponible ; anciennes données conservées." });
    }
    return Response.json({ error: "Clé API football non configurée." }, { status: 503 });
  }

  try {
    // football-data.org limite chaque recherche à 10 jours maximum.
    // On récupère donc les 90 prochains jours en 9 tranches de 10 jours.
    const today = new Date();
    const rangeEnd = new Date(today);
    rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 89);
    const allMatches = [];
    let batchStart = new Date(today);

    while (batchStart <= rangeEnd) {
      const batchEnd = new Date(batchStart);
      batchEnd.setUTCDate(batchEnd.getUTCDate() + 9);
      if (batchEnd > rangeEnd) batchEnd.setTime(rangeEnd.getTime());

      const dateFrom = batchStart.toISOString().slice(0, 10);
      const dateTo = batchEnd.toISOString().slice(0, 10);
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

      const batchData = await response.json();
      allMatches.push(...(batchData.matches || []));
      batchStart = new Date(batchEnd);
      batchStart.setUTCDate(batchStart.getUTCDate() + 1);
    }

    // Les fiches équipes contiennent le stade habituel (venue).
    // Cette liste est mise en cache 24 h pour limiter les appels API.
    let teamVenues = {};
    try {
      const cache = caches.default;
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

    const matches = allMatches.filter(match => match.utcDate).map(match => ({
      competition: match.competition?.code || codesById[String(match.competition?.id)] || "",
      home: match.homeTeam?.name || "Équipe à confirmer",
      away: match.awayTeam?.name || "Équipe à confirmer",
      utcDate: match.utcDate,
      venue: match.venue || teamVenues[String(match.homeTeam?.id)] || "",
      city: "",
      country: match.area?.name || ""
    }));
    matches.sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));

    await kv.put(cacheKey, JSON.stringify({ updatedAt: now, matches }));
    return Response.json({ matches, unavailable: [], warning: null });
  } catch (error) {
    console.error("ERREUR FOOTBALL TRAVELSPORT :", error);
    if (saved && Array.isArray(saved.matches)) {
      return Response.json({
        matches: saved.matches,
        cached: true,
        warning: "Le fournisseur est momentanément indisponible ; dernières données conservées."
      });
    }
    return Response.json(
      { error: "Impossible de joindre le fournisseur de données football. Réessaie dans quelques minutes." },
      { status: 502 }
    );
  }
}
