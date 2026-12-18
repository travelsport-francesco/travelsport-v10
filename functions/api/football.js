// TRAVELSPORT V9 - Football Cloudflare

const competitions = ["2015", "2021", "2014", "2019", "2002", "2001"];
const codesById = { "2015": "FL1", "2021": "PL", "2014": "PD", "2019": "SA", "2002": "BL1", "2001": "CL" };

function normalizeMatch(match, teamVenues = {}) {
  const competition = match.competition?.code || match.competition || codesById[String(match.competition?.id)] || "";
  const home = match.home || match.homeTeam?.name || "Équipe à confirmer";
  const away = match.away || match.awayTeam?.name || "Équipe à confirmer";
  const homeTeamId = String(match.homeTeam?.id || "");
  return {
    competition,
    home,
    away,
    utcDate: match.utcDate || "",
    venue: match.venue || match.stadium || teamVenues[homeTeamId] || "",
    city: match.city || "",
    country: match.country || match.area?.name || ""
  };
}

export async function onRequest(context) {
  const kv = context.env.F1_CACHE;
  if (!kv) return Response.json({ error: "Stockage des calendriers non configuré." }, { status: 503 });

  const now = Date.now();
  const legacyKey = "football_calendar_venues_v3";

  // Les matchs ne contiennent pas toujours le stade : on complète avec
  // le stade officiel de l'équipe qui reçoit, mis en cache pendant 24 h.
  let teamVenues = {};
  try {
    const savedTeams = await kv.get("football_team_venues_v1", "json");
    if (savedTeams && savedTeams.updatedAt && now - savedTeams.updatedAt < 24 * 60 * 60 * 1000) {
      teamVenues = savedTeams.venues || {};
    } else if (context.env.FOOTBALL_DATA_TOKEN) {
      const teamsResponse = await fetch("https://api.football-data.org/v4/teams?limit=500", {
        headers: { "X-Auth-Token": context.env.FOOTBALL_DATA_TOKEN }
      });
      if (teamsResponse.ok) {
        const teamsData = await teamsResponse.json();
        for (const team of teamsData.teams || []) {
          if (team.id && team.venue) teamVenues[String(team.id)] = team.venue;
        }
        await kv.put("football_team_venues_v1", JSON.stringify({ updatedAt: now, venues: teamVenues }), { expirationTtl: 30 * 24 * 60 * 60 });
      }
    }
  } catch (error) {
    console.error("Récupération des stades des équipes :", error);
  }
  let saved = null;
  try { saved = await kv.get(legacyKey, "json"); } catch (error) {
    console.error("Lecture du calendrier football :", error);
  }

  const token = context.env.FOOTBALL_DATA_TOKEN;
  if (!token) {
    if (saved && Array.isArray(saved.matches)) {
      return Response.json({ matches: saved.matches, cached: true, warning: "Clé API indisponible ; anciennes données conservées." });
    }
    return Response.json({ error: "Clé API football non configurée." }, { status: 503 });
  }

  // Un seul appel fournisseur par visite : les 90 jours sont construits progressivement
  // en tranches de 10 jours, conservées séparément dans KV.
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const chunks = [];
  for (let offset = 0; offset < 90; offset += 10) {
    const from = new Date(today);
    from.setUTCDate(from.getUTCDate() + offset);
    const to = new Date(from);
    to.setUTCDate(to.getUTCDate() + 9);
    const fromText = from.toISOString().slice(0, 10);
    const toText = to.toISOString().slice(0, 10);
    chunks.push({ key: "football_chunk_" + fromText, fromText, toText });
  }

  let matchesById = new Map();
  let missingChunk = null;
  try {
    for (const chunk of chunks) {
      const part = await kv.get(chunk.key, "json");
      if (part && Array.isArray(part.matches) && now - part.updatedAt < 10 * 24 * 60 * 60 * 1000) {
        for (const match of part.matches) { const item = normalizeMatch(match, teamVenues); if (item.utcDate) matchesById.set(String(match.id || [item.utcDate, item.home, item.away].join("|")), item); }
      } else if (!missingChunk) {
        missingChunk = chunk;
      }
    }

    if (missingChunk) {
      const cooldown = await kv.get("football_api_cooldown");
      if (!cooldown || Number(cooldown) <= now) {
        const url = "https://api.football-data.org/v4/matches?competitions=" +
          encodeURIComponent(competitions.join(",")) + "&status=SCHEDULED&dateFrom=" +
          missingChunk.fromText + "&dateTo=" + missingChunk.toText;
        const response = await fetch(url, { headers: { "X-Auth-Token": token } });

        if (response.status === 429) {
          const retryAfter = Number(response.headers.get("Retry-After")) || 60;
          await kv.put("football_api_cooldown", String(now + Math.max(60, retryAfter) * 1000), { expirationTtl: Math.max(120, retryAfter + 30) });
          const existing = Array.from(matchesById.values());
          if (!existing.length && saved && Array.isArray(saved.matches)) existing.push(...saved.matches);
          return Response.json({
            matches: existing,
            cached: true,
            partial: true,
            warning: "Le fournisseur a atteint sa limite temporaire. Les matchs déjà mémorisés restent affichés."
          });
        }

        if (!response.ok) {
          const details = (await response.text()).slice(0, 400);
          const existing = Array.from(matchesById.values());
          if (!existing.length && saved && Array.isArray(saved.matches)) existing.push(...saved.matches);
          if (existing.length) return Response.json({ matches: existing, cached: true, partial: true, warning: "Mise à jour momentanément impossible : HTTP " + response.status + ". Les données mémorisées sont conservées." });
          return Response.json({ error: "Le fournisseur de données football a répondu HTTP " + response.status + ". Détail : " + details }, { status: response.status });
        }

        const data = await response.json();
        const rawMatches = data.matches || [];
        await kv.put(missingChunk.key, JSON.stringify({ updatedAt: now, matches: rawMatches }), { expirationTtl: 12 * 24 * 60 * 60 });
        for (const match of rawMatches) {
          const item = normalizeMatch(match, teamVenues);
          if (item.utcDate) matchesById.set(String(match.id || [item.utcDate, item.home, item.away].join("|")), item);
        }
      }
    }
  } catch (error) {
    console.error("Chargement progressif football :", error);
    const existing = Array.from(matchesById.values());
    if (!existing.length && saved && Array.isArray(saved.matches)) existing.push(...saved.matches);
    if (existing.length) return Response.json({ matches: existing, cached: true, partial: true, warning: "Le fournisseur est momentanément indisponible ; les données mémorisées sont conservées." });
    return Response.json({ error: "Impossible de joindre le fournisseur de données football. Réessaie dans quelques minutes." }, { status: 502 });
  }

  const matches = Array.from(matchesById.values()).sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));
  const complete = !missingChunk || matches.length > 0;
  if (matches.length) {
    await kv.put(legacyKey, JSON.stringify({ updatedAt: now, matches }));
  }
  return Response.json({
    matches,
    cached: !missingChunk,
    partial: !!missingChunk,
    warning: missingChunk ? "Calendrier en cours de remplissage : une tranche de 10 jours est chargée par visite." : null
  });
}
