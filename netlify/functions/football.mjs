// TRAVELSPORT V8 - Cinq championnats, requetes separees.
const codes = ['FL1', 'PL', 'PD', 'SA', 'BL1'];

export default async function () {
  const token = process.env.FOOTBALL_DATA_TOKEN;
  if (!token) {
    return Response.json({ error: 'Cle API FOOTBALL_DATA_TOKEN non configuree.' }, { status: 503 });
  }

  const results = [];
  const unavailable = [];
  // Une requete par championnat pour eviter les erreurs du filtre combine.
  for (const code of codes) {
    try {
      const url = `https://api.football-data.org/v4/competitions/${code}/matches?status=SCHEDULED`;
      const response = await fetch(url, { headers: { 'X-Auth-Token': token } });
      if (!response.ok) {
        unavailable.push(`${code} (HTTP ${response.status})`);
        continue;
      }
      const body = await response.json();
      for (const match of body.matches || []) {
        if (!match.utcDate) continue;
        results.push({
          competition: code,
          home: match.homeTeam?.name || 'Equipe a confirmer',
          away: match.awayTeam?.name || 'Equipe a confirmer',
          utcDate: match.utcDate
        });
      }
    } catch (_) {
      unavailable.push(`${code} (connexion impossible)`);
    }
  }

  results.sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));
  if (!results.length && unavailable.length === codes.length) {
    return Response.json({ error: 'Aucun championnat accessible : ' + unavailable.join(', ') }, { status: 502 });
  }
  return Response.json({
    matches: results,
    unavailable,
    warning: unavailable.length ? 'Certains championnats sont indisponibles : ' + unavailable.join(', ') : null
  }, { headers: { 'Cache-Control': 'public, max-age=900, s-maxage=3600' } });
}
