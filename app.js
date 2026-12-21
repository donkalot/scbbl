(function () {
  'use strict';

  const L = window.Logic;
  const $app = document.getElementById('app');
  const SQUAD_KEY = 'scbbl-squad';
  const D = {};
  const seasonCache = {};
  let grid, leagueRounds, squadOf, seasons, current, projCache;

  // ---------- helpers ----------
  // Object.hasOwn needs iOS 15.4+.
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const source = u => {
    if (!u) return '';
    let host = null;
    try { const p = new URL(u); if (p.protocol === 'https:') host = p.hostname.replace(/^www\./, ''); } catch { /* plain-text source */ }
    return host ? ` <a class="muted" href="${esc(u)}" rel="noopener">${esc(host)}</a>` : ` <span class="muted">${esc(u)}</span>`;
  };
  const fix = (v, d = 1) => (v == null || !isFinite(v) ? '–' : v.toFixed(d));
  const team = t => `<span class="team t-${esc(t || 'TBC')}">${esc(t || 'TBC')}</span>`;
  const day = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const shortDay = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const newsDay = d => (Date.now() - Date.parse(d)) / 864e5 > 120
    ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : shortDay(d);
  const when = iso => new Date(iso).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const go = hash => { location.hash = hash; };

  async function json(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  }
  function season(s) {
    return seasonCache[s] || (seasonCache[s] = json(`data/matches/${s.replace('/', '-')}.json`));
  }
  let elsewhereP;
  const elsewhere = () => elsewhereP || (elsewhereP = json('data/elsewhere.json'));
  const yearDay = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
  const monthYear = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { month: 'short', year: 'numeric', timeZone: 'UTC' });

  function mySquad() {
    try { return JSON.parse(localStorage.getItem(SQUAD_KEY)) || []; } catch { return []; }
  }
  function toggleSquad(pid) {
    const s = mySquad();
    const i = s.indexOf(pid);
    if (i >= 0) s.splice(i, 1); else s.push(pid);
    localStorage.setItem(SQUAD_KEY, JSON.stringify(s));
    return i < 0;
  }
  const TRADES_KEY = 'scbbl-trades', FIELD_KEY = 'scbbl-field';
  function tradeBook() {
    try {
      const b = JSON.parse(localStorage.getItem(TRADES_KEY));
      return { trades: (b && b.trades) || [], boosts: (b && b.boosts) || [] };
    } catch { return { trades: [], boosts: [] }; }
  }
  const saveTradeBook = b => localStorage.setItem(TRADES_KEY, JSON.stringify(b));
  function fieldPins() {
    try { return JSON.parse(localStorage.getItem(FIELD_KEY)) || {}; } catch { return {}; }
  }
  // The bank and squad from the last SuperCoach import, which together set what this squad can cost.
  const BANK_KEY = 'scbbl-bank';
  function scBank() {
    try {
      const b = JSON.parse(localStorage.getItem(BANK_KEY));
      return b && Number.isInteger(b.bank) && Array.isArray(b.squad) ? b : null;
    } catch { return null; }
  }
  function squadButton(pid) {
    const inSquad = mySquad().includes(pid);
    return `<button class="sq${inSquad ? ' in' : ''}" data-squad="${esc(pid)}" title="${inSquad ? 'Remove from' : 'Add to'} my squad">${inSquad ? '✓' : '+'}</button>`;
  }
  $app.addEventListener('click', e => {
    const b = e.target.closest('[data-squad]');
    if (!b) return;
    const added = toggleSquad(b.dataset.squad);
    b.classList.toggle('in', added);
    b.textContent = added ? '✓' : '+';
    b.title = `${added ? 'Remove from' : 'Add to'} my squad`;
    if (b.dataset.rerender) route();
  });
  // Bookmarklet links are for dragging to the bookmarks bar; clicking one here does nothing.
  $app.addEventListener('click', e => { if (e.target.closest('a[href^="javascript:"]')) e.preventDefault(); });

  const name = pid => (squadOf[pid] && squadOf[pid].n) || (D.players[pid] && D.players[pid].n) || pid;
  function projOf(pid) {
    if (!(pid in projCache)) {
      const p = L.projection(D.players[pid], seasons, current, squadOf[pid] && squadOf[pid].f20);
      projCache[pid] = p.g || squadOf[pid] ? p : null;
    }
    return projCache[pid];
  }
  const proj = pid => (projOf(pid) ? projOf(pid).avg : null);
  function projWhy(p) {
    const form = p.fn ? `${fix(p.formAvg)} in ${p.fn} T20s elsewhere` : 'no T20s elsewhere';
    if (!p.g) {
      const who = p.kind === 'import' ? `${L.PROJ.minForm}+ T20s elsewhere` : `fewer than ${L.PROJ.minForm} T20s elsewhere`;
      return `No BBL games in the last two seasons: flat ${p.avg} for a ${p.back ? 'returning' : 'new'} player with ${who} (${form})`;
    }
    const lift = Math.abs(p.lift) >= 0.05 ? `, ${p.lift > 0 ? '+' : ''}${fix(p.lift)} for form (${form})` : '';
    return `${fix(p.raw)} in ${p.g} recent BBL games, ${fix(p.base)} after the pull to average${lift}`;
  }
  const teamOf = pid => squadOf[pid] && squadOf[pid].team;
  const expIn = (pid, x) => (x ? L.expected(proj(pid), x.played, teamOf(pid)) : 0);
  const gameCls = n => (n === 0 ? 'g0' : n >= 3 ? 'g3' : n === 2 ? 'g2' : '');
  const nextRound = () => leagueRounds.find(r => r.round === L.tradeRound(D.fixture, leagueRounds, Date.now())) || leagueRounds[leagueRounds.length - 1];
  function link(pid) {
    return `<a href="#/player/${encodeURIComponent(pid)}">${esc(name(pid))}</a>`;
  }
  function rounds16(pid) {
    const s = squadOf[pid];
    return L.playerRounds(s && s.team, pid, grid, D.availability);
  }
  function roundLabel(r) {
    return `R${r.round} <span class="muted">${shortDay(r.start)}–${shortDay(r.end)}</span>`;
  }
  function draftBanner() {
    return D.rounds.draft ? `<div class="banner"><b>Draft rounds.</b> ${esc(D.rounds.note)}</div>` : '';
  }
  const sc = pid => (D.sc && D.sc.players[pid]) || null;
  const price = v => `${v < 0 ? '−' : ''}$${(Math.abs(v) / 1000).toFixed(1)}k`;
  const priceMove = s => (s && s.chg ? ` <span class="chg" style="color:var(--${s.chg > 0 ? 'good' : 'bad'})" title="Price change this season">${s.chg > 0 ? '▲' : '▼'}${price(Math.abs(s.chg))}</span>` : '');
  const signed = v => `${v >= 0.05 ? '+' : v <= -0.05 ? '−' : ''}${fix(Math.abs(v))}`;
  const GAP_LABEL = { under: ['ok', 'underpriced'], over: ['no', 'overpriced'] };
  function gapText(g) {
    if (!g) return '';
    const title = `Priced for ${fix(g.implied)} a game${g.label ? `: ${GAP_LABEL[g.label][1]}` : ''}`;
    return g.label ? `<span class="pill ${GAP_LABEL[g.label][0]}" title="${title}">${signed(g.gap)}</span>` : `<span title="${title}">${signed(g.gap)}</span>`;
  }
  function scNote() {
    if (!D.sc) return '<p class="muted">No SuperCoach prices yet.</p>';
    const r = D.rounds.rounds.find(x => x.round === D.sc.round);
    const text = `SuperCoach prices and ownership for round ${D.sc.round}, saved ${when(D.sc.updated)}.`;
    // SC reprices after every round, so a snapshot is only stale once its round has been played.
    return r && L.localDate(new Date().toISOString()) > r.end
      ? `<div class="banner"><b>Old prices.</b> ${esc(text)} Round ${D.sc.round} has finished, so prices have moved since.</div>`
      : `<p class="muted">${esc(text)}</p>`;
  }

  // ---------- players ----------
  function viewPlayers(params) {
    const defRound = nextRound().round;
    const st = { q: params.get('q') || '', team: params.get('team') || '', pos: params.get('pos') || '', scope: params.get('scope') || 'squad', sort: params.get('sort') || 'proj',
                 r: leagueRounds.some(x => x.round === Number(params.get('r'))) ? Number(params.get('r')) : defRound };
    $app.innerHTML = `
      <h2>Players</h2>
      <div class="row card">
        <input type="search" id="q" placeholder="Search players" value="${esc(st.q)}" aria-label="Search players">
        <select id="team" aria-label="Team"><option value="">All teams</option>${L.TEAMS.map(t => `<option${t === st.team ? ' selected' : ''}>${t}</option>`).join('')}</select>
        ${D.sc ? `<select id="pos" aria-label="SuperCoach position"><option value="">All positions</option>${['WKP', 'BAT', 'BWL'].map(x => `<option${x === st.pos ? ' selected' : ''}>${x}</option>`).join('')}</select>` : ''}
        <select id="scope" aria-label="Which players">
          <option value="squad"${st.scope === 'squad' ? ' selected' : ''}>BBL|16 squads</option>
          <option value="mine"${st.scope === 'mine' ? ' selected' : ''}>My squad</option>
          <option value="all"${st.scope === 'all' ? ' selected' : ''}>Everyone since 2011</option>
        </select>
        <select id="rnd" aria-label="Round">${leagueRounds.map(r => `<option value="${r.round}"${r.round === st.r ? ' selected' : ''}>Round ${r.round}</option>`).join('')}</select>
      </div>
      <p class="muted">Proj = expected SC points a game: the last two BBL seasons (plus this one) pulled towards the league average of ${L.PROJ.mean}, harder the fewer games, nudged by T20 form elsewhere for players with few BBL games. Players with no recent BBL games get a flat value by type (see the player page).
        The round column (pick the round above) adds up Proj over the games the player is available for that round, so a double counts twice, ${fix(L.HOME_EDGE, 2)} up at home and down away; ×2 is the number of games. Green = double, red = bye. T20 elsewhere = SC points per game in T20Is and franchise T20 leagues over the last 12 months, scored with the same table (games in brackets; under 5 games sorts last). Squads as of ${esc(D.squads.as_of)}.</p>
      ${D.sc ? `<p class="muted">vs price = Proj minus the average the SC price pays for. SC prices at about $${L.PRICE.perPoint.toLocaleString('en-AU')} a point of last season's average, so one big or injury-hit season sets the price, while Proj looks at two seasons. Green at +${L.PRICE.band} or more (underpriced), red at −${L.PRICE.band} or less (overpriced). Backtested on 992 BBL player-seasons from 2013/14: +5 to +10 beat their price the next season 64% of the time and +15 or more 79%; −5 or less only 16–26%. Shown only for players with recent BBL games and at least ${L.PRICE.minGames} SC games last season (SC blends a default into the price below that). Tested on start-of-season prices; once SC reprices in season, prices follow recent rounds.</p>` : ''}
      ${scNote()}
      <div class="scroll"><table id="ptable"></table></div>`;
    const latest = seasons[seasons.length - 1];
    const ids = new Set(Object.keys(squadOf));
    for (const pid of Object.keys(D.players)) ids.add(pid);
    const rows = [...ids].map(pid => {
      const p = D.players[pid];
      const a = p && p.s[latest];
      const lastSeason = p ? Object.keys(p.s).sort().pop() : null;
      return { pid, n: name(pid), sq: squadOf[pid], sc: sc(pid), last: a ? L.seasonLine(a) : null, a, proj: proj(pid), gap: L.priceGap(projOf(pid), sc(pid)),
               lastTeam: lastSeason && p.s[lastSeason].t, lastSeason, rounds: squadOf[pid] ? rounds16(pid) : null };
    });
    const roundCell = r => {
      const x = r.rx;
      if (!x) return '<td></td>';
      if (!x.games) return '<td class="cell g0" title="Bye">Bye</td>';
      const n = x.missed.length ? `${x.available}/${x.games}` : x.available;
      const title = x.missed.length ? `Unavailable for ${x.missed.length} of ${x.games}` : `${x.games} game${x.games > 1 ? 's' : ''}`;
      return `<td class="cell ${x.missed.length ? 'gx' : gameCls(x.available)}" title="${title}">${fix(r.rexp, 0)} <span class="muted">×${n}</span></td>`;
    };
    // Fewer than 5 games is too small a sample to rank with everyone else.
    const elseRank = r => (!r.ew ? -2 : r.ew.m < 5 ? -1 + r.ew.avg / 1e4 : r.ew.avg);
    const sorters = {
      proj: (a, b) => (b.proj ?? -1) - (a.proj ?? -1),
      value: (a, b) => (b.gap ? b.gap.gap : -1e9) - (a.gap ? a.gap.gap : -1e9),
      round: (a, b) => (b.rexp ?? -1) - (a.rexp ?? -1),
      else: (a, b) => elseRank(b) - elseRank(a),
      name: (a, b) => a.n.localeCompare(b.n),
      price: (a, b) => ((b.sc && b.sc.price) || 0) - ((a.sc && a.sc.price) || 0),
      own: (a, b) => ((b.sc && b.sc.own) || 0) - ((a.sc && a.sc.own) || 0),
      runs: (a, b) => ((b.a && b.a.r) || 0) - ((a.a && a.a.r) || 0),
      wk: (a, b) => ((b.a && b.a.wk) || 0) - ((a.a && a.a.wk) || 0),
    };

    function render() {
      const q = st.q.trim().toLowerCase();
      const mine = new Set(mySquad());
      let list = rows.filter(r =>
        (st.scope === 'all' || (st.scope === 'mine' ? mine.has(r.pid) : r.sq)) &&
        (!st.team || (r.sq ? r.sq.team : r.lastTeam) === st.team) &&
        (!st.pos || (r.sc && r.sc.pos.includes(st.pos))) &&
        (!q || r.n.toLowerCase().includes(q)));
      for (const r of list) {
        r.rx = r.rounds && r.rounds[st.r];
        r.rexp = r.rx ? expIn(r.pid, r.rx) : null;
      }
      list.sort(own(sorters, st.sort) ? sorters[st.sort] : sorters.proj);
      const shown = list.slice(0, 200);
      const th = (key, label) => `<th${key === 'name' ? ' class="l"' : ''}><a href="#" data-sort="${key}">${label}${st.sort === key ? ' ▾' : ''}</a></th>`;
      document.getElementById('ptable').innerHTML = `
        <thead><tr><th></th>${th('name', 'Player')}<th class="l">Team</th>${D.sc ? `<th class="l">Pos</th>${th('price', 'Price')}${th('own', 'Own %')}` : ''}${th('proj', 'Proj')}${D.sc ? th('value', 'vs price') : ''}${th('round', `R${st.r}`)}${th('else', 'T20 elsewhere')}<th>M ${esc(latest)}</th><th>SC avg</th>${th('runs', 'Runs')}<th>SR</th>${th('wk', 'Wkts')}<th>Econ</th></tr></thead>
        <tbody>${shown.map(r => `<tr>
          <td>${squadButton(r.pid)}</td>
          <td class="l name">${link(r.pid)} ${r.sq && r.sq.os ? `<span class="pill os">${esc(r.sq.os)}</span>` : ''}${r.sq && r.sq.new ? ' <span class="pill">new</span>' : ''}</td>
          <td class="l">${r.sq ? team(r.sq.team) : `<span class="muted">${esc(r.lastTeam || '')} ${esc(r.lastSeason || '')}</span>`}</td>
          ${D.sc ? `<td class="l">${r.sc ? esc(r.sc.pos.join('/')) : ''}${r.sc && r.sc.inj ? ` <span class="pill no">${esc(r.sc.inj)}</span>` : ''}</td>
          <td>${r.sc ? price(r.sc.price) + priceMove(r.sc) : ''}</td><td>${r.sc && r.sc.own != null ? fix(r.sc.own) : ''}</td>` : ''}
          <td><b>${fix(r.proj)}</b></td>
          ${D.sc ? `<td>${gapText(r.gap)}</td>` : ''}
          ${roundCell(r)}
          <td>${r.ew ? `${fix(r.ew.avg)} <span class="muted">(${r.ew.m})</span>` : ''}</td>
          <td>${r.a ? r.a.m : ''}</td><td>${r.last ? fix(r.last.avg) : ''}</td>
          <td>${r.a ? r.a.r : ''}</td><td>${r.last ? fix(r.last.sr, 0) : ''}</td>
          <td>${r.a ? r.a.wk : ''}</td><td>${r.last && r.a.lb ? fix(r.last.econ, 2) : ''}</td></tr>`).join('')}
        </tbody>`;
      if (list.length > shown.length) document.getElementById('ptable').insertAdjacentHTML('beforeend', `<caption class="muted" style="caption-side:bottom;padding:8px">Showing 200 of ${list.length}. Search to narrow.</caption>`);
      const qs = new URLSearchParams(Object.entries(st).filter(([k, v]) => v && !(k === 'scope' && v === 'squad') && !(k === 'sort' && v === 'proj') && !(k === 'r' && v === defRound)));
      history.replaceState(null, '', `#/players${qs.toString() ? '?' + qs : ''}`);
    }
    document.getElementById('q').addEventListener('input', e => { st.q = e.target.value; render(); });
    document.getElementById('team').addEventListener('change', e => { st.team = e.target.value; render(); });
    document.getElementById('scope').addEventListener('change', e => { st.scope = e.target.value; render(); });
    document.getElementById('rnd').addEventListener('change', e => { st.r = Number(e.target.value); render(); });
    if (D.sc) document.getElementById('pos').addEventListener('change', e => { st.pos = e.target.value; render(); });
    document.getElementById('ptable').addEventListener('click', e => {
      const a = e.target.closest('[data-sort]');
      if (!a) return;
      e.preventDefault();
      st.sort = a.dataset.sort;
      render();
    });
    render();
    elsewhere().then(e => {
      for (const r of rows) {
        const y = e.players[r.pid] && e.players[r.pid].y.t20;
        if (y && y.scm) r.ew = { avg: y.sc / y.scm, m: y.scm };
      }
      if (document.getElementById('ptable')) render();
    });
  }

  // ---------- player ----------
  async function viewPlayer(pid) {
    const p = D.players[pid];
    const sq = squadOf[pid];
    if (!p && !sq) {
      $app.innerHTML = `<div class="card"><h2>Player not found</h2><a href="#/players">Back to players</a></div>`;
      return;
    }
    const events = L.eventsFor(pid, D.availability);
    const shifts = D.roles.filter(r => r.pid === pid);
    const notes = D.notes.filter(n => n.pid === pid);
    const pr = rounds16(pid);
    const career = p ? Object.values(p.s).reduce((t, a) => ({ sc: t.sc + a.sc, m: t.m + a.m }), { sc: 0, m: 0 }) : { sc: 0, m: 0 };
    const playerSeasons = p ? Object.keys(p.s).sort() : [];
    const latestPlayed = playerSeasons[playerSeasons.length - 1];
    const s = sc(pid);
    const gap = L.priceGap(projOf(pid), s);

    $app.innerHTML = `
      <p><a href="#/players">← Players</a></p>
      <div class="row"><h2 style="margin:0">${esc(name(pid))}</h2>${squadButton(pid)}
        ${sq ? team(sq.team) : `<span class="pill">not in a BBL|16 squad</span>`}
        ${sq && sq.os ? `<span class="pill os">Overseas · ${esc(sq.os)}</span>` : ''}
        ${sq && sq.c ? '<span class="pill ok">Captain</span>' : ''}
        ${sq && sq.new ? '<span class="pill">No BBL history</span>' : ''}</div>
      <div class="stats" style="margin-top:12px">
        <div class="stat"><span class="muted">Proj</span><b>${fix(proj(pid))}</b>${projOf(pid) ? `<span class="muted" id="projwhy">${esc(projWhy(projOf(pid)))}</span>` : ''}</div>
        <div class="stat"><span class="muted">${esc(latestPlayed || 'Last season')} avg</span><b>${latestPlayed ? fix(p.s[latestPlayed].sc / p.s[latestPlayed].m) : '–'}</b></div>
        <div class="stat"><span class="muted">Career avg</span><b>${career.m ? fix(career.sc / career.m) : '–'}</b></div>
        <div class="stat"><span class="muted">Last 5 avg</span><b id="last5">–</b></div>
        <div class="stat"><span class="muted">BBL matches</span><b>${career.m}</b></div>
        ${s ? `<div class="stat"><span class="muted">SC price</span><b>${price(s.price)}</b>${s.chg ? `<span class="muted" id="pricechg">${priceMove(s)} this season</span>` : ''}</div>
        <div class="stat"><span class="muted">SC position</span><b>${esc(s.pos.join(' / '))}</b></div>
        <div class="stat"><span class="muted">Owned</span><b>${s.own != null ? fix(s.own) + '%' : '–'}</b></div>
        ${gap ? `<div class="stat" id="pricegap"><span class="muted">Proj vs price</span><b>${gapText(gap)}</b><span class="muted">Priced for ${fix(gap.implied)} a game, Proj ${fix(proj(pid))}${gap.label ? `: ${GAP_LABEL[gap.label][1]}` : ''}</span></div>` : ''}
        ${s.prev ? `<div class="stat"><span class="muted">Official SC 2025-26</span><b>${fix(s.prev[1] / s.prev[0])}</b><span class="muted">${s.prev[1]} pts in ${s.prev[0]}</span></div>` : ''}` : ''}
      </div>
      ${s && s.inj ? `<div class="banner"><b>SuperCoach status:</b> ${esc(s.inj)}</div>` : ''}
      <div id="spark" class="card hidden"></div>
      ${events.length || shifts.length || notes.length ? `<h3>News and availability</h3><div class="card feed">
        ${events.map(e => `<div class="item"><span class="date">${shortDay(e.start)}–${shortDay(e.end)}</span><span>${e.likely ? '<span class="pill warn">Likely out</span>' : '<span class="pill no">Unavailable</span>'} ${esc(e.name)}${e.likely ? ' <span class="muted">(squad not named yet)</span>' : ''} ${e.verified ? '' : '<span class="pill">dates unverified</span>'}</span></div>`).join('')}
        ${shifts.map(s => `<div class="item"><span class="date">${newsDay(s.date)}</span><span>${esc(s.text)}</span></div>`).join('')}
        ${notes.map(n => `<div class="item"><span class="date">${newsDay(n.date)}</span><span>${esc(n.text)}${source(n.source)}</span></div>`).join('')}
      </div>` : ''}
      ${sq ? `<h3>BBL|16 games</h3>${draftBanner()}<div class="scroll"><table>
        <thead><tr><th class="l">Round</th><th class="l">Matches</th><th>Playing</th></tr></thead>
        <tbody>${leagueRounds.map(r => {
          const games = grid[sq.team][r.round];
          const x = pr[r.round];
          return `<tr><td class="l">${roundLabel(r)}</td>
            <td class="l">${games.map(m => `${x.missed.includes(m) ? '<s>' : ''}${esc(when(m.start))} ${m.home === sq.team ? 'v' : '@'} ${team(m.home === sq.team ? m.away : m.home)}${x.missed.includes(m) ? '</s>' : ''}`).join('<br>') || '<span class="muted">Bye</span>'}</td>
            <td class="cell ${x.available === 0 ? 'g0' : x.available >= 2 ? 'g2' : ''}">${x.available}</td></tr>`;
        }).join('')}</tbody></table></div>` : ''}
      ${sq ? `<h3>Other competitions</h3><div id="else" class="muted">Loading…</div>` : ''}
      ${p ? `<h3>BBL seasons</h3><div class="scroll"><table>
        <thead><tr><th class="l">Season</th><th class="l">Team</th><th>M</th><th>SC avg</th><th>SC</th><th>Runs</th><th>Inn</th><th>NO</th><th>HS</th><th>Avg</th><th>SR</th><th>50/100</th><th>Overs</th><th>Wkts</th><th>Econ</th><th>Dots</th><th>Mdn</th><th>Ct</th><th>St</th><th>RO</th></tr></thead>
        <tbody>${playerSeasons.slice().reverse().map(s => {
          const a = p.s[s];
          const x = L.seasonLine(a);
          return `<tr><td class="l">${esc(s)}</td><td class="l">${team(a.t)}</td><td>${a.m}</td><td><b>${fix(x.avg)}</b></td><td>${a.sc}</td>
            <td>${a.r}</td><td>${a.inn}</td><td>${a.no}</td><td>${a.hs}</td><td>${fix(x.batAvg)}</td><td>${fix(x.sr, 0)}</td><td>${a.fifty}/${a.hund}</td>
            <td>${a.lb ? x.overs : ''}</td><td>${a.lb ? a.wk : ''}</td><td>${a.lb ? fix(x.econ, 2) : ''}</td><td>${a.lb ? a.dots : ''}</td><td>${a.lb ? a.mdn : ''}</td>
            <td>${a.ct}</td><td>${a.st}</td><td>${a.ro}</td></tr>`;
        }).join('')}</tbody></table></div>
        <h3>Match log</h3><div id="log" class="muted">Loading matches…</div>
        <h3>By venue</h3><div id="venues" class="muted">Loading…</div>` : ''}`;

    if (sq) renderElsewhere(pid, sq);
    if (!p) return;
    const recentSeasons = playerSeasons.slice(-2);
    async function renderLog(which) {
      // A later route replaces #app, so a disconnected element means the user has moved on, maybe to another player.
      const shown = document.getElementById('log');
      const log = L.playerLog(pid, await Promise.all(which.map(season)));
      if (!shown.isConnected) return;
      const recent = log.slice(-5);
      document.getElementById('last5').textContent = recent.length ? fix(recent.reduce((t, g) => t + g.sc, 0) / recent.length) : '–';
      const last20 = log.slice(-20).map(g => g.sc);
      const spark = document.getElementById('spark');
      if (last20.length > 1) {
        spark.classList.remove('hidden');
        spark.innerHTML = `<span class="muted">SC points, last ${last20.length} games (max ${Math.max(...last20)})</span><br>
          <svg class="spark" width="100%" height="48" viewBox="0 0 300 48" preserveAspectRatio="none"><path d="${L.sparkPath(last20, 300, 44)}" fill="none" stroke="#14213d" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
      }
      const more = which.length < playerSeasons.length;
      document.getElementById('log').outerHTML = `<div id="log"><div class="scroll"><table>
        <thead><tr><th class="l">Date</th><th class="l">Opp</th><th class="l">Venue</th><th>Pos</th><th>Bat</th><th>Bowl</th><th>Field</th><th>SC</th></tr></thead>
        <tbody>${log.slice().reverse().map(g => `<tr>
          <td class="l">${esc(g.date)}${g.final ? ' <span class="pill">final</span>' : ''}</td><td class="l">${team(g.opp)}</td><td class="l">${esc((g.venue || '').split(',')[0])}</td>
          <td>${g.bat_pos || ''}</td>
          <td>${g.batted ? `${g.r}${g.out ? '' : '*'} (${g.bf})` : '<span class="muted">dnb</span>'}</td>
          <td>${g.lb ? `${L.overs(g.lb)}-${g.mdn}-${g.rc}-${g.wk}` : ''}</td>
          <td>${[g.ct && `${g.ct}ct`, g.st && `${g.st}st`, g.ro && `${g.ro}ro`].filter(Boolean).join(' ')}</td>
          <td><b>${g.sc}</b></td></tr>`).join('')}</tbody></table></div>
        ${more ? `<p><button id="more">Show all ${playerSeasons.length} seasons</button></p>` : ''}</div>`;
      if (more) document.getElementById('more').addEventListener('click', () => renderLog(playerSeasons));
      const v = L.venueSplits(log);
      document.getElementById('venues').outerHTML = `<div id="venues" class="scroll"><table>
        <thead><tr><th class="l">Venue</th><th>M</th><th>SC avg</th></tr></thead>
        <tbody>${v.map(x => `<tr><td class="l">${esc(x.venue)}</td><td>${x.m}</td><td>${fix(x.avg)}</td></tr>`).join('')}</tbody></table>
        <p class="muted">From the ${which.length === playerSeasons.length ? 'whole career' : `${which.join(' and ')} seasons`}.</p></div>`;
    }
    await renderLog(recentSeasons);
  }

  const GROUPS = { t20: 'T20', od: 'One-day', fc: 'First-class' };

  async function renderElsewhere(pid, sq) {
    const el = document.getElementById('else');
    const e = await elsewhere();
    if (!el.isConnected) return;
    const x = e.players[pid];
    if (!x) {
      el.textContent = 'No games found in internationals, the Sheffield Shield, the One-Day Cup or the franchise T20 leagues.';
      return;
    }
    const codes = Object.keys(e.comps).filter(c => x.c[c]);
    const groups = Object.keys(GROUPS).filter(g => codes.some(c => e.comps[c].g === g));
    const st = { g: groups.includes('t20') ? 't20' : groups[0], all: false };
    const cells = (a, sc) => {
      const v = L.aggLine(a);
      return `<td>${a.m}</td><td>${sc && a.scm ? `<b>${fix(v.scAvg)}</b>` : ''}</td><td>${a.r}</td><td>${a.inn}</td><td>${a.no}</td><td>${v.hs}</td>
        <td>${fix(v.batAvg)}</td><td>${fix(v.sr, 0)}</td><td>${a.f50}/${a.h100}</td>
        <td>${a.lb ? v.overs : ''}</td><td>${a.lb ? a.wk : ''}</td><td>${v.bb}</td><td>${a.lb ? fix(v.bowlAvg) : ''}</td><td>${a.lb ? fix(v.econ, 2) : ''}</td>
        <td>${a.ct}</td><td>${a.st}</td>`;
    };
    function render() {
      const y = x.y[st.g];
      const rows = codes.filter(c => e.comps[c].g === st.g).map(c => {
        const comp = e.comps[c];
        const seasonKeys = Object.keys(x.c[c]).sort().reverse();
        const span = seasonKeys.length > 1 ? `${seasonKeys[seasonKeys.length - 1]}–${seasonKeys[0]}` : seasonKeys[0];
        return `<tr><td class="l"><b>${esc(comp.name)}</b></td><td class="l">${esc(span)}</td>${cells(L.sumAggs(seasonKeys.map(s => x.c[c][s])), comp.sc)}</tr>` +
          (st.all && seasonKeys.length > 1 ? seasonKeys.map(s => `<tr><td></td><td class="l">${esc(s)}</td>${cells(x.c[c][s], comp.sc)}</tr>`).join('') : '');
      }).join('');
      el.className = '';
      el.innerHTML = `
        <div class="row" style="margin-bottom:8px">${groups.map(g => `<button data-g="${g}"${g === st.g ? ' class="on"' : ''}>${GROUPS[g]}</button>`).join('')}
          <button data-all>${st.all ? 'Hide' : 'Show'} seasons</button></div>
        <div class="scroll"><table class="pin">
          <thead><tr><th class="l">Competition</th><th class="l">Seasons</th><th>M</th><th>SC avg</th><th>Runs</th><th>Inn</th><th>NO</th><th>HS</th><th>Bat avg</th><th>SR</th><th>50/100</th><th>Overs</th><th>Wkts</th><th>Best</th><th>Bowl avg</th><th>Econ</th><th>Ct</th><th>St</th></tr></thead>
          <tbody><tr class="gx"><td class="l"><b>Since ${esc(monthYear(e.since))}</b></td><td class="l muted">all ${GROUPS[st.g]}</td>${y ? cells(y, st.g === 't20') : '<td colspan="16" class="l muted">No games</td>'}</tr>${rows}</tbody></table></div>
        <h3>Last ${x.f.length} games elsewhere</h3>
        <div class="scroll"><table>
          <thead><tr><th class="l">Date</th><th class="l">Competition</th><th>Bat</th><th>Bowl</th><th>SC</th><th class="l">Opponent</th></tr></thead>
          <tbody>${x.f.slice().reverse().map(f => `<tr><td class="l">${esc(yearDay(f.d))}</td><td class="l">${esc(e.comps[f.c].name)}</td>
            <td>${f.b.length ? esc(L.battingText(f.b)) : '<span class="muted">dnb</span>'}</td><td>${esc(L.bowlingText(f.w))}</td><td>${f.sc != null ? `<b>${f.sc}</b>` : ''}</td>
            <td class="l">${esc(f.o)}</td></tr>`).join('')}</tbody></table></div>
        <p class="muted">SC avg here is SC-equivalent: the BBL scoring table applied to T20 games elsewhere. It isn't given for The Hundred (5-ball overs), one-day or first-class cricket.
          ${sq.cs ? `Matched by name to Cricsheet's ${esc(x.n)}.` : ''}</p>`;
    }
    el.addEventListener('click', ev => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.g) st.g = b.dataset.g; else st.all = !st.all;
      render();
    });
    render();
  }

  // ---------- planner ----------
  function viewPlanner(params) {
    const sel = Number(params.get('r')) || null;
    const squad = mySquad().filter(pid => squadOf[pid] || D.players[pid]);
    const entries = squad.map(pid => {
      const rounds = rounds16(pid);
      return { pid, avg: proj(pid), team: teamOf(pid), rounds, exp: Object.fromEntries(Object.entries(rounds).map(([r, x]) => [r, expIn(pid, x)])) };
    })
      .sort((a, b) => (a.team || 'ZZZ').localeCompare(b.team || 'ZZZ') || (b.avg ?? 0) - (a.avg ?? 0));
    const selRound = leagueRounds.find(r => r.round === sel);

    $app.innerHTML = `
      <h2>Doubles and byes</h2>${draftBanner()}
      <div class="scroll"><table class="pin">
        <thead><tr><th class="l">Team</th>${leagueRounds.map(r => `<th><a href="#/planner?r=${r.round}">${roundLabel(r)}</a></th>`).join('')}<th>Total</th></tr></thead>
        <tbody>${L.TEAMS.map(t => `<tr><td class="l">${team(t)}</td>${leagueRounds.map(r => {
          const g = grid[t][r.round];
          const opp = g.map(m => `${m.home === t ? 'v' : '@'} ${m.home === t ? m.away : m.home} ${day(L.localDate(m.start))}`).join('\n');
          return `<td class="cell ${gameCls(g.length)}" data-t="${t}" data-r="${r.round}" title="${esc(opp || 'Bye')}">${g.length}</td>`;
        }).join('')}<td>${leagueRounds.reduce((s, r) => s + grid[t][r.round].length, 0)}</td></tr>`).join('')}</tbody>
      </table></div>
      <p class="muted">Green = double, dark green = triple, red = bye. A blue dot is a game with rain forecast (light = Med, dark = High, hollow = early forecast).
        Hover a cell for opponents and rain, or tap a round heading for its matches.</p>
      ${selRound ? `<div class="card"><b>Round ${selRound.round}</b> · ${day(selRound.start)} – ${day(selRound.end)}
        <div class="scroll"><table id="rtable"><tbody>${D.fixture.filter(m => m.stage === 'league' && L.roundOf(L.localDate(m.start), leagueRounds) === selRound).map(m => `
          <tr data-id="${m.id}"><td class="l">${esc(when(m.start))}</td><td class="l"><a href="#/match/${m.id}">${team(m.home)} v ${team(m.away)}</a></td><td class="l muted">${esc(m.venue ? `${m.venue.name}, ${m.venue.city}` : 'TBC')}</td><td class="l rain"></td></tr>`).join('')}
        </tbody></table></div></div>` : ''}
      <h2 style="margin-top:24px">My squad</h2>
      ${entries.length ? `<div class="scroll"><table>
        <thead><tr><th></th><th class="l">Player</th><th class="l">Team</th><th>Proj</th>${leagueRounds.map(r => `<th>R${r.round}</th>`).join('')}<th>Games</th></tr></thead>
        <tbody>${entries.map(e => `<tr><td>${squadButton(e.pid).replace('<button', '<button data-rerender="1"')}</td>
          <td class="l name">${link(e.pid)}</td><td class="l">${e.team ? team(e.team) : '<span class="pill no">no club</span>'}</td><td>${fix(e.avg)}</td>
          ${leagueRounds.map(r => {
            const x = e.rounds[r.round];
            if (!x) return '<td class="cell g0">0</td>';
            const missed = x.missed.length ? `Unavailable for ${x.missed.length} of ${x.games}` : '';
            return `<td class="cell ${x.missed.length ? 'gx' : gameCls(x.available)}" data-pid="${esc(e.pid)}" data-r="${r.round}" title="${esc(missed)}">${x.available}${x.missed.length ? `/${x.games}` : ''}${x.available && e.avg != null ? `<br><small class="muted">${fix(e.exp[r.round], 0)}</small>` : ''}</td>`;
          }).join('')}
          <td>${Object.values(e.rounds).reduce((s, x) => s + x.available, 0)}</td></tr>`).join('')}</tbody>
        <tfoot>
          <tr><th class="l" colspan="4">Players with a game</th>${leagueRounds.map(r => `<th>${entries.filter(e => e.rounds[r.round] && e.rounds[r.round].available).length}</th>`).join('')}<th></th></tr>
          <tr id="atrisk"><th class="l" colspan="4" title="Games your players are available for that have Med or High rain forecast">Games at rain risk</th>${leagueRounds.map(r => `<td data-r="${r.round}"></td>`).join('')}<td></td></tr>
          <tr><th class="l" colspan="4">Captain options (expected points)</th>${leagueRounds.map(r => `<td class="l" style="font-size:.8rem;white-space:normal;min-width:110px">${L.captainPicks(entries, r.round).map(c => `${esc(name(c.pid))} <span class="muted">${fix(c.value, 0)}</span>`).join('<br>') || '–'}</td>`).join('')}<td></td></tr>
        </tfoot></table></div>
        <p class="muted">Each cell is the player's games that round, with expected points for the round under it. A cell like 1/2 means the player misses one of two games for a listed clash. Proj is expected SC points a game (how it's worked out is on the Players tab).
          Round expected points and captain options add up Proj over the games the player is available for, ${fix(L.HOME_EDGE, 2)} up at home and down away; neutral grounds get neither.</p>`
      : `<div class="card">Your squad is empty. Add players with the <b>+</b> button on the <a href="#/players">Players</a> tab. It's saved on this device only.</div>`}`;
    plannerRain(entries, selRound);
  }

  // Forecast rain only: the 10-year history is a ground's long-run average, not a reason to trade.
  async function plannerRain(entries, selRound) {
    const token = view;
    const live = m => m.venue && Date.parse(m.end) > Date.now();
    const soon = D.fixture.filter(m => m.stage === 'league' && live(m) && Date.parse(m.start) - Date.now() < FORECAST_DAYS * 864e5);
    const shown = selRound ? D.fixture.filter(m => m.stage === 'league' && live(m) && roundOfMatch(m) && roundOfMatch(m).round === selRound.round) : [];
    const rain = {};
    await Promise.all([...new Set([...soon, ...shown])].map(m => rainFor(m).then(r => { rain[m.id] = r; })));
    if (token !== view) return;

    for (const m of shown) {
      const el = document.querySelector(`#rtable tr[data-id="${m.id}"] .rain`);
      if (el) el.innerHTML = rainPill(rain[m.id]);
    }
    const wet = m => { const r = rain[m.id]; return r && r.kind === 'forecast' && r.level !== 'Low' ? r : null; };
    const inRange = new Set(soon.map(m => roundOfMatch(m) && roundOfMatch(m).round));
    const mark = (el, games) => {
      const hits = games.filter(wet);
      if (!el || !hits.length) return;
      const worst = hits.some(m => wet(m).level === 'High') ? 'High' : 'Med';
      const early = hits.every(m => wet(m).early);
      el.insertAdjacentHTML('beforeend', `<i class="wet ${worst}${early ? ' early' : ''}"></i>`);
      el.title = [el.title, ...hits.map(m => `${m.home} v ${m.away} ${shortDay(L.localDate(m.start))}: rain ${wet(m).level}, ${wet(m).maxP}% · ${fix(wet(m).mm)} mm${wet(m).early ? ' (early forecast)' : ''}`)].filter(Boolean).join('\n');
    };
    for (const t of L.TEAMS) for (const r of leagueRounds) mark(document.querySelector(`td[data-t="${t}"][data-r="${r.round}"]`), grid[t][r.round]);
    for (const r of leagueRounds) {
      let high = 0, med = 0;
      for (const e of entries) {
        const x = e.rounds[r.round];
        if (!x || !e.team) continue;
        const games = grid[e.team][r.round].filter(m => !x.missed.includes(m));
        mark(document.querySelector(`td[data-pid="${CSS.escape(e.pid)}"][data-r="${r.round}"]`), games);
        for (const m of games) { const w = wet(m); if (w) w.level === 'High' ? high++ : med++; }
      }
      const el = document.querySelector(`#atrisk td[data-r="${r.round}"]`);
      if (el && inRange.has(r.round)) {
        el.innerHTML = high + med ? [high && `<span class="pill no">${high} High</span>`, med && `<span class="pill warn">${med} Med</span>`].filter(Boolean).join(' ') : '<span class="muted">0</span>';
      }
    }
  }

  // ---------- team ----------
  // Runs on supercoach.com.au with the user's own login. Re-fetches the statsPlayers request the team page
  // already made, for the round being picked, and hands only player ids, picks and the bank to this site;
  // the token never leaves SuperCoach.
  function bookmarklet() {
    const site = location.href.split('#')[0];
    const code = `(async()=>{try{
if(location.hostname!=='www.supercoach.com.au')return alert('Open your team page on supercoach.com.au first, logged in, then click this bookmark.');
const u=performance.getEntriesByType('resource').map(e=>e.name).filter(n=>new URL(n).origin===location.origin&&/\\/api\\/bbl\\/classic\\/v1\\/userteams\\/\\d+\\/statsPlayers/.test(new URL(n).pathname)).pop();
if(!u)return alert('Open or reload your team page in SuperCoach BBL, then click this bookmark again.');
let t=localStorage.getItem('VMLS:news:accessToken');try{const j=JSON.parse(t);t=typeof j=='string'?j:j&&(j.accessToken||j.access_token||j.token)}catch(e){}
if(!t)return alert('Log in to SuperCoach first.');
const get=async x=>{const r=await fetch(x,{headers:{Authorization:'Bearer '+t}});if(!r.ok)throw new Error('SuperCoach answered '+r.status+'. Reload your team page and try again.');return r.json()};
let d;
try{const c=(await get(u.replace(/userteams\\/.*/,'settings?min=false'))).competition||{};
if(c.next_round){const x=new URL(u);x.searchParams.set('round',c.next_round);d=await get(x.href)}}catch(e){}
if(!d||!(d.players||[]).length)d=await get(u);
const rd=(d.players[0]||{}).round,s=(d.stats||[]).filter(x=>x&&x.round<=rd).sort((a,b)=>b.round-a.round)[0]||{};
location.href=${JSON.stringify(site)}+'#/team?r='+(rd||'')+(Number.isInteger(s.salarycap)?'&bank='+s.salarycap:'')+'&sc='+encodeURIComponent(d.players.map(p=>p.player_id+':'+p.picked).join(','));
}catch(e){alert('Import failed: '+e.message)}})()`;
    return 'javascript:' + encodeURIComponent(code.replace(/\n/g, ''));
  }

  function importCard(params, rules) {
    const idToPid = Object.fromEntries(Object.entries(D.sc.players).map(([pid, r]) => [r.id, pid]));
    if (params.get('sc')) {
      const t = L.scImport(L.scPicks(params.get('sc')), idToPid);
      const r = leagueRounds.find(x => x.round === Number(params.get('r')));
      const bank = /^\d{1,9}$/.test(params.get('bank') || '') ? Number(params.get('bank')) : null;
      const mine = mySquad();
      const same = mine.length === t.squad.length && t.squad.every(pid => mine.includes(pid));
      return {
        t, r, bank,
        html: `<div class="card" id="import"><b>Import your SuperCoach team${r ? ` for round ${r.round}` : ''}</b>
          ${t.squad.length ? `<p style="margin:6px 0">${t.squad.length} players, ${Object.values(t.pins).filter(v => v === 'in').length} on field${t.captain ? `, captain ${esc(name(t.captain))}` : ''}${bank != null ? `, ${price(bank)} in the bank` : ''}.
            ${mine.length && !same ? `This replaces your squad of ${mine.length} here.` : ''}
            ${r ? `Round ${r.round} on field will match your SuperCoach side${t.captain ? ' and captain' : ''}.` : ''}</p>
            ${t.missing.length ? `<p class="muted">${t.missing.length} SuperCoach player${t.missing.length > 1 ? 's aren\'t' : ' isn\'t'} in our price list yet and ${t.missing.length > 1 ? 'are' : 'is'} left out, so the budget here is short by what they're worth.</p>` : ''}
            <button data-import="1">Import</button> <a href="#/team">Cancel</a>`
          : '<p>None of those players are in our price list. <a href="#/team">Close</a></p>'}</div>`,
      };
    }
    return {
      html: `<details class="card" id="importhelp"><summary><b>Import your team from SuperCoach</b></summary>
        <p>Drag this link to your bookmarks bar: <a id="scbm" class="pill" href="${esc(bookmarklet())}">SC BBL import</a>.
          Then open your team page on supercoach.com.au, logged in, and click the bookmark. It brings your squad, on-field picks, captain and bank here, as they stand for the next round.
          It runs in your own browser and sends nothing but player numbers and your bank to this site: your login stays on SuperCoach.</p>
        <p class="muted">On a phone: <button id="copybm">Copy the bookmark</button>, save any page as a bookmark, edit it, paste this over its address and name it "SC BBL import". On your team page, type that name in the address bar and pick the bookmark.</p>
        <p class="muted">If the bookmark stops working: open your team page with DevTools (F12) on the Network tab, find the <code>statsPlayers</code> request (in SuperCoach, open the next round so it's the one with your latest trades), right-click it, choose Copy response and paste it here.</p>
        <textarea id="scpaste" rows="3" style="width:100%" placeholder="Paste the statsPlayers response"></textarea>
        <div class="row"><button id="scpastego">Import pasted team</button> <span id="scpasteerr" class="muted"></span></div></details>`,
    };
  }

  function viewTeam(params) {
    if (!D.sc) {
      $app.innerHTML = '<h2>Team</h2><div class="card">No SuperCoach prices yet, so the cap and positions can\'t be checked.</div>';
      return;
    }
    const rules = D.sc.rules;
    const mine = mySquad();
    const seat = pid => ({ pid, pos: sc(pid).pos, price: sc(pid).price });
    const squad = mine.filter(sc).map(seat);
    const notSc = mine.filter(pid => !sc(pid));
    const fit = L.slotFit(squad, rules.positions);
    const cost = squad.reduce((s, p) => s + p.price, 0);
    // SuperCoach's budget is the bank plus what the squad would sell for now, so it grows as prices rise.
    const bank = scBank();
    const worth = bank && bank.squad.filter(pid => typeof pid === 'string' && own(D.sc.players, pid)).reduce((s, pid) => s + sc(pid).price, 0);
    const limit = bank ? bank.bank + worth : rules.cap;
    const left = limit - cost;
    const open = fit.slots.filter(s => !s.pid);
    const pool = Object.keys(D.sc.players).filter(pid => !mine.includes(pid)).map(seat);
    const cheapest = Math.min(...pool.map(p => p.price));
    const now = Date.now();
    const next = leagueRounds.find(r => r.round === L.tradeRound(D.fixture, leagueRounds, now)) || leagueRounds[leagueRounds.length - 1];
    const locked = now >= Date.parse(rules.lockout);
    const book = tradeBook();
    const ts = L.tradeStatus(book, rules, next.round);
    const games = pid => {
      const r = rounds16(pid);
      const n = x => (r[x.round] ? r[x.round].available : 0);
      const ahead = leagueRounds.filter(x => x.round >= next.round);
      return { next: n(next), rest: ahead.reduce((s, x) => s + n(x), 0), exp: ahead.reduce((s, x) => s + (expIn(pid, r[x.round]) ?? 0), 0) };
    };
    const inj = pid => (sc(pid).inj ? ` <span class="pill no">${esc(sc(pid).inj)}</span>` : '');
    const posText = pid => esc(sc(pid).pos.join('/'));

    const out = squad.some(p => p.pid === params.get('out')) ? params.get('out') : null;
    const pick = !out && open.some(s => s.pos === params.get('pick')) ? params.get('pick') : null;
    const sort = params.get('sort') || 'proj';
    let picker = '';
    if (out || pick) {
      // A pick must leave at least the cheapest price for every other open seat.
      const budget = out ? left + sc(out).price : left - (open.length - 1) * cheapest;
      const base = out ? squad.filter(p => p.pid !== out) : squad;
      const opts = L.fitting(base, pool, rules.positions, budget)
        .filter(p => out || pick === 'FLX' || p.pos.includes(pick))
        .map(p => ({ ...p, proj: proj(p.pid), g: games(p.pid) }));
      const keys = {
        proj: p => p.proj ?? -1,
        total: p => p.g.exp,
        cheap: p => -p.price,
      };
      const by = own(keys, sort) ? keys[sort] : keys.proj;
      opts.sort((a, b) => by(b) - by(a));
      const outProj = out ? proj(out) : null;
      const qs = out ? `out=${encodeURIComponent(out)}` : `pick=${pick}`;
      const noTrade = out && locked && !ts.roundLeft;
      picker = `<div class="card" id="picker">
        <b>${out ? `Trade out ${esc(name(out))}` : `Fill the open ${pick} seat`}</b>
        <span class="muted">· up to ${price(budget)}${out ? '' : open.length > 1 ? `, keeping ${price(cheapest)} for each of the other ${open.length - 1} open seats` : ''} · <a href="#/team">close</a></span>
        ${noTrade ? `<div class="banner" id="notrade">${next.round === 1 ? 'There are no trades in round 1. Trading opens for round 2 once round 1 is over.'
          : `No trades left in round ${next.round}. Undo a trade from this round to free one${ts.canBoost ? ', or use a boost' : ''}.`}</div>` : ''}
        <div class="row" style="margin:8px 0">Sort: ${[['proj', 'Proj'], ['total', 'Expected points left'], ['cheap', 'Cheapest']].map(([k, t]) =>
          `<a href="#/team?${qs}&sort=${k}"${k === sort ? ' style="font-weight:700"' : ''}>${t}</a>`).join(' · ')}</div>
        ${opts.length ? `<div class="scroll"><table id="opts">
          <thead><tr><th></th><th class="l">Player</th><th class="l">Team</th><th class="l">Pos</th><th>Price</th><th>Proj</th>${out ? '<th>Gain</th>' : ''}<th>R${next.round}</th><th>Games left</th></tr></thead>
          <tbody>${opts.slice(0, 20).map(p => `<tr><td><button data-in="${esc(p.pid)}"${out ? ` data-out="${esc(out)}"` : ''}${noTrade ? ' disabled' : ''}>${out ? 'Swap' : 'Add'}</button></td>
            <td class="l name">${link(p.pid)}${inj(p.pid)}</td><td class="l">${team(squadOf[p.pid] && squadOf[p.pid].team)}</td><td class="l">${posText(p.pid)}</td>
            <td>${price(p.price)}${priceMove(sc(p.pid))}</td><td>${fix(p.proj)}</td>${out ? `<td>${p.proj != null && outProj != null ? (p.proj >= outProj ? '+' : '') + fix(p.proj - outProj) : '–'}</td>` : ''}
            <td>${p.g.next}</td><td>${p.g.rest}</td></tr>`).join('')}</tbody></table></div>`
          : budget < cheapest ? `<p>Not enough money: the cheapest player is ${price(cheapest)}. Trade someone out for a cheaper player first.</p>`
          : '<p>Nobody fits that budget and still leaves everyone a seat.</p>'}
      </div>`;
    }

    const problems = [
      left < 0 && `Over ${bank ? 'your budget' : 'the cap'} by ${price(-left)}.`,
      fit.unplaced.length && `No seat for ${fit.unplaced.map(name).join(', ')}: SuperCoach allows ${Object.entries(rules.positions).map(([p, r]) => `${r.squad} ${p}`).join(', ')}.`,
      notSc.length && `Not in SuperCoach: ${notSc.map(name).join(', ')}. They don't count here.`,
    ].filter(Boolean);
    const row = (slot, pid) => {
      if (!pid) return `<tr class="open"><td class="l"><b>${slot}</b></td><td class="l muted" colspan="7">Open</td>
        <td class="l"><a href="#/team?pick=${slot}">Pick</a></td></tr>`;
      const g = games(pid);
      return `<tr${pid === out ? ' style="background:var(--warn-bg)"' : ''}><td class="l"><b>${slot}</b></td><td class="l name">${link(pid)}${inj(pid)}</td>
        <td class="l">${team(squadOf[pid] && squadOf[pid].team)}</td><td class="l">${posText(pid)}</td><td>${price(sc(pid).price)}${priceMove(sc(pid))}</td><td>${fix(proj(pid))}</td>
        <td>${g.next}</td><td>${g.rest}</td>
        <td class="l"><a href="#/team?out=${encodeURIComponent(pid)}">Trade</a> ${squadButton(pid).replace('<button', '<button data-rerender="1"')}</td></tr>`;
    };

    const imp = importCard(params, rules);
    const rulesText = `None in round 1, then ${rules.trades_round} a round from round 2. Unused trades don't carry over. A boost adds an extra trade to a round of your choice, in up to ${rules.boosts} rounds.`;
    const trades = `<div class="card" id="trades"><b>Trades</b>
      ${!locked ? `<p class="muted" style="margin:6px 0 0">Changes are free until the first lockout, ${esc(when(rules.lockout))}. After that, each Swap here counts as a trade. ${rulesText}</p>` : `
        <div class="stats">
          <div class="stat"><span class="muted">Round ${next.round}</span><b id="tround">${ts.inRound}/${ts.roundMax}</b></div>
          <div class="stat"><span class="muted">Used</span><b id="tseason">${ts.used}/${rules.trades_total}</b></div>
          <div class="stat"><span class="muted">Still usable</span><b id="tleft">${ts.left}</b></div>
          <div class="stat"><span class="muted">Boosts left</span><b id="tboosts">${ts.boostsLeft}/${rules.boosts}</b></div>
        </div>
        <div style="margin:8px 0">${ts.boosted ? (ts.inRound <= rules.trades_round ? `<button data-boost="off">Cancel the boost in round ${next.round}</button>` : `<span class="muted">Boost used in round ${next.round}.</span>`)
          : ts.canBoost ? `<button data-boost="on">Use a boost in round ${next.round} (+1 trade)</button>` : ''}</div>
        ${book.trades.length ? `<div class="scroll"><table id="tlog"><tbody>${book.trades.map((t, i) => ({ ...t, i })).reverse().map(t => `<tr>
          <td class="l">R${t.round}</td><td class="l">${link(t.out)} → ${link(t.in)}</td>
          <td class="l">${t.round === next.round ? `<button data-undo="${t.i}" title="Swap back and get the trade back">Undo</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <p class="muted" style="margin:6px 0 0">Counts Swaps made here since the lockout, against the round still being played (now round ${next.round}). Undo works until that round ends. ${rulesText} Still usable counts this round's spare trades, ${rules.trades_round} for each later round and the boosts you can still fit in. Adding or removing players with ✓ and + isn't counted.</p>`}
    </div>`;

    const fr = leagueRounds.find(r => r.round === Number(params.get('field'))) || next;
    const rk = String(fr.round);
    const pins = fieldPins()[rk] || {};
    const roundOf16 = pid => rounds16(pid)[fr.round] || { games: 0, available: 0, missed: [], played: [] };
    const sidePlayers = squad.map(p => ({ pid: p.pid, pos: p.pos, value: expIn(p.pid, roundOf16(p.pid)) ?? 0 }));
    const side = L.bestField(sidePlayers, rules.positions, rules.emergencies, pins);
    const onField = side.seats.filter(s => s.pid).map(s => s.pid);
    const val = pid => sidePlayers.find(p => p.pid === pid).value;
    const myCap = captains()[rk];
    const capt = onField.includes(myCap) ? myCap : side.captain;
    const vice = onField.filter(pid => pid !== capt && val(pid) > 0).sort((a, b) => val(b) - val(a))[0];
    const emOf = Object.fromEntries(side.emergencies.map(s => [s.pid, s.pos]));
    const score = L.fieldScore(onField.map(val), rules.scoring || rules.active, capt ? val(capt) : 0);
    const gamesCell = pid => {
      const x = roundOf16(pid);
      return `<td${x.missed.length ? ` title="Unavailable for ${x.missed.length} of ${x.games}"` : ''}>${x.available}${x.missed.length ? `/${x.games}` : ''}</td>`;
    };
    const pinButton = (pid, onF) => pins[pid]
      ? `<span class="pill">${pins[pid] === 'in' ? 'kept on' : 'kept off'}</span> <button data-pin="${esc(pid)}" data-to="">Auto</button>`
      : `<button data-pin="${esc(pid)}" data-to="${onF ? 'out' : 'in'}">${onF ? 'Bench' : 'Play'}</button>`;
    const fieldRow = s => {
      if (!s.pid) return `<tr class="open"><td class="l"><b>${s.pos}</b></td><td class="l muted" colspan="7">Nobody left for this seat</td></tr>`;
      const pid = s.pid;
      return `<tr><td class="l"><b>${s.pos}</b></td><td class="l name">${link(pid)}${inj(pid)}${pid === capt ? ' <span class="pill">C</span>' : pid === vice ? ' <span class="pill">VC</span>' : ''}</td>
        <td class="l">${team(squadOf[pid] && squadOf[pid].team)}</td>${gamesCell(pid)}<td>${fix(proj(pid))}</td><td><b>${fix(val(pid), 0)}</b></td>
        <td><button class="cap${myCap === pid ? ' on' : ''}" data-cap="${esc(pid)}" title="${myCap === pid ? 'Remove as' : 'Make'} my captain for round ${fr.round} (double points)">C</button></td>
        <td class="l">${pinButton(pid, true)}</td></tr>`;
    };
    const field = !squad.length ? '' : `
      <h2 style="margin-top:24px">On field</h2>
      <div class="row" id="fround">${leagueRounds.map(r => `<a href="#/team?field=${r.round}"${r === fr ? ' style="font-weight:700"' : ''}>R${r.round}</a>`).join(' · ')}</div>
      <div class="stats">
        <div class="stat"><span class="muted">Round ${fr.round} projection</span><b id="fscore">${fix(score, 0)}</b></div>
        <div class="stat"><span class="muted">Playing</span><b>${onField.filter(pid => val(pid) > 0).length}/${rules.active}</b></div>
      </div>
      ${Object.keys(pins).length ? `<p><button data-pin="*" data-to="" id="unpin">Clear all ${Object.keys(pins).length} keep on/off picks</button> <span class="muted">to see the suggested side</span></p>` : ''}
      ${side.unseated.length ? `<div class="banner">No on-field seat left for ${side.unseated.map(name).map(esc).join(', ')}, kept on by you.</div>` : ''}
      <div class="scroll"><table id="field">
        <thead><tr><th class="l">Seat</th><th class="l">Player</th><th class="l">Team</th><th>Games</th><th>Proj</th><th>Exp</th><th></th><th></th></tr></thead>
        <tbody>${side.seats.map(fieldRow).join('')}</tbody></table></div>
      ${side.bench.length ? `<h3>Bench</h3><div class="scroll"><table id="bench">
        <thead><tr><th class="l">Player</th><th class="l">Team</th><th class="l">Pos</th><th>Games</th><th>Proj</th><th>Exp</th><th></th></tr></thead>
        <tbody>${side.bench.map(p => `<tr><td class="l name">${link(p.pid)}${inj(p.pid)}${emOf[p.pid] ? ` <span class="pill" title="Emergency: comes on if your on-field ${emOf[p.pid]} doesn't play">E ${emOf[p.pid]}</span>` : ''}</td>
          <td class="l">${team(squadOf[p.pid] && squadOf[p.pid].team)}</td><td class="l">${posText(p.pid)}</td>${gamesCell(p.pid)}<td>${fix(proj(p.pid))}</td><td>${fix(p.value, 0)}</td>
          <td class="l">${pinButton(p.pid, false)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <p class="muted">Exp is Proj for each game in round ${fr.round}, after listed clashes, so doubles count twice, ${fix(L.HOME_EDGE, 2)} up for a home game and down for an away one (the measured league-wide edge; nobody's own home record repeats from year to year). The side fields the highest Exp that fits ${Object.entries(rules.positions).map(([p, r]) => `${r.active} ${p}`).join(', ')}.
        Only your best ${rules.scoring || rules.active} on-field scores count, plus your captain's again, and the projection adds them up the same way.
        Emergencies (E) are the best bench player with a game for each position, at most ${rules.emergencies}.        The captain button is the same one as on the match page.</p>`;

    $app.innerHTML = `
      <h2>Team</h2>
      ${scNote()}
      <div class="stats">
        <div class="stat"><span class="muted">Players</span><b>${squad.length}/${rules.squad}</b></div>
        <div class="stat"><span class="muted">Cost</span><b>${price(cost)}</b></div>
        <div class="stat"><span class="muted">Left of ${price(limit)}</span><b id="left"${left < 0 ? ' style="color:#c53030"' : ''}>${price(left)}</b>${bank ? `<span class="muted" id="budget">${price(bank.bank)} bank + ${price(worth)} for your imported squad now</span>` : ''}</div>
        <div class="stat"><span class="muted">Per open seat</span><b>${open.length ? price(left / open.length) : '–'}</b></div>
      </div>
      ${imp.html}
      ${problems.length ? `<div class="banner" id="problems">${problems.map(esc).join('<br>')}</div>` : ''}
      ${trades}
      ${picker}
      <div class="scroll"><table id="team">
        <thead><tr><th class="l">Seat</th><th class="l">Player</th><th class="l">Team</th><th class="l">Pos</th><th>Price</th><th>Proj</th><th>R${next.round}</th><th>Games left</th><th></th></tr></thead>
        <tbody>${fit.slots.map(s => row(s.pos, s.pid)).join('')}${fit.unplaced.map(pid => row('–', pid)).join('')}</tbody>
      </table></div>
      <p class="muted">SuperCoach squads are ${rules.squad} players under ${price(rules.cap)}: ${Object.entries(rules.positions).map(([p, r]) => `${r.squad} ${p}`).join(', ')}, where FLX can be anyone.
        ${bank ? `After an import your budget is your SuperCoach bank plus what the imported players are worth at today's prices, as in SuperCoach, so a Swap here sells and buys at today's prices.` :'Import your team to use your SuperCoach bank and current team value instead.'}
        A dual-position player sits wherever leaves room for the rest. Games are from round ${next.round} on, after listed clashes. Proj is expected SC points a game (see the Players tab).
        This uses the same squad as the Players and Planner tabs, saved on this device only.</p>
      ${field}`;

    const saveSquad = s => localStorage.setItem(SQUAD_KEY, JSON.stringify(s));
    $app.onclick = e => {
      const b = e.target.closest('[data-in],[data-undo],[data-boost],[data-pin],[data-cap],[data-import],#copybm,#scpastego');
      if (!b || b.disabled) return;
      const d = b.dataset;
      if (b.id === 'copybm') {
        navigator.clipboard.writeText(bookmarklet()).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = 'Copy failed'; });
        return;
      }
      if (b.id === 'scpastego') {
        let picks = [], resp = null;
        try { resp = JSON.parse(document.getElementById('scpaste').value); picks = L.scPicks(resp); } catch { /* reported below */ }
        if (!picks.length) {
          document.getElementById('scpasteerr').textContent = "That isn't a statsPlayers response: it should start with {\"stats\":";
          return;
        }
        // The bank only moves with trades, so a round with no entry yet keeps the last one.
        const st = ((Array.isArray(resp.stats) && resp.stats) || []).filter(x => x && x.round <= picks[0].round).sort((a, b) => b.round - a.round)[0] || {};
        go(`#/team?r=${picks[0].round || ''}${Number.isInteger(st.salarycap) ? `&bank=${st.salarycap}` : ''}&sc=${encodeURIComponent(picks.map(p => `${p.id}:${p.picked}`).join(','))}`);
        return;
      }
      if (d.import) {
        saveSquad(imp.t.squad);
        if (imp.bank != null) localStorage.setItem(BANK_KEY, JSON.stringify({ bank: imp.bank, squad: imp.t.squad }));
        else localStorage.removeItem(BANK_KEY);
        if (imp.r) {
          const all = fieldPins();
          all[imp.r.round] = imp.t.pins;
          localStorage.setItem(FIELD_KEY, JSON.stringify(all));
          const caps = captains();
          if (imp.t.captain) caps[imp.r.round] = imp.t.captain; else delete caps[imp.r.round];
          localStorage.setItem(CAPTAIN_KEY, JSON.stringify(caps));
        }
        go(imp.r ? `#/team?field=${imp.r.round}` : '#/team');
        return;
      }
      if (d.in) {
        const s = mySquad();
        const i = d.out ? s.indexOf(d.out) : -1;
        if (i >= 0) s[i] = d.in; else s.push(d.in);
        saveSquad(s);
        if (i >= 0 && Date.now() >= Date.parse(rules.lockout)) {
          book.trades.push({ round: next.round, out: d.out, in: d.in, at: new Date().toISOString() });
          saveTradeBook(book);
        }
        if (location.hash === '#/team') route(); else go('#/team');
        return;
      }
      if (d.undo) {
        const [t] = book.trades.splice(Number(d.undo), 1);
        const s = mySquad();
        if (s.includes(t.in) && !s.includes(t.out)) { s[s.indexOf(t.in)] = t.out; saveSquad(s); }
        saveTradeBook(book);
      } else if (d.boost) {
        book.boosts = d.boost === 'on' ? [...book.boosts, next.round] : book.boosts.filter(r => r !== next.round);
        saveTradeBook(book);
      } else if (d.pin) {
        const all = fieldPins();
        const p = all[rk] || {};
        if (d.pin === '*') for (const k of Object.keys(p)) delete p[k];
        else if (d.to) p[d.pin] = d.to; else delete p[d.pin];
        all[rk] = p;
        localStorage.setItem(FIELD_KEY, JSON.stringify(all));
      } else if (d.cap) {
        const caps = captains();
        if (caps[rk] === d.cap) delete caps[rk]; else caps[rk] = d.cap;
        localStorage.setItem(CAPTAIN_KEY, JSON.stringify(caps));
      }
      route();
    };
  }

  // ---------- availability ----------
  function viewAvailability() {
    const evs = D.availability.events.slice().sort((a, b) => a.start.localeCompare(b.start));
    const startD = D.rounds.rounds[0].start, endD = D.rounds.rounds[D.rounds.rounds.length - 1].end;
    const t0 = Date.parse(startD), span = Date.parse(endD) + 864e5 - t0;
    const pos = (s, e) => {
      const a = Date.parse(s < startD ? startD : s), b = Date.parse(e > endD ? endD : e) + 864e5;
      return `left:${(100 * (a - t0) / span).toFixed(2)}%;width:${(100 * (b - a) / span).toFixed(2)}%`;
    };
    const affected = [...new Set(D.availability.links.filter(l => l.pid).map(l => l.pid))].map(pid => {
      const sq = squadOf[pid];
      const out = L.eventsFor(pid, D.availability);
      const games = sq ? Object.values(grid[sq.team]).flat().filter(m => out.some(e => { const d = L.localDate(m.start); return e.start <= d && d <= e.end; })) : [];
      return { pid, sq, out, games: games.sort((x, y) => x.start.localeCompare(y.start)) };
    }).sort((a, b) => b.games.length - a.games.length);
    $app.innerHTML = `
      <h2>Availability</h2>
      <p class="muted">International duty and clashing leagues against the BBL|16 rounds. Hatched bars have dates we haven't confirmed yet.</p>
      <div class="timeline scroll"><div style="min-width:640px">
        <div class="tl-label muted">Rounds</div>
        <div class="tl-row">${D.rounds.rounds.map(r => `<div class="tl-bar k-round" style="${pos(r.start, r.end)}" title="${esc(`${day(r.start)} – ${day(r.end)}`)}">${r.finals ? 'Finals' : 'R' + r.round}</div>`).join('')}</div>
        ${evs.filter(e => !['injury', 'personal'].includes(e.kind) && e.end >= startD && e.start <= endD).map(e => `<div class="tl-label">${esc(e.name)} <span class="muted">${shortDay(e.start)}–${shortDay(e.end)}</span> ${e.verified ? '<span class="pill ok">verified</span>' : '<span class="pill">unverified</span>'}${source(e.source)}</div>
          <div class="tl-row"><div class="tl-bar k-${esc(e.kind)}${e.verified ? '' : ' unverified'}" style="${pos(e.start, e.end)}"></div></div>`).join('')}
      </div></div>
      <h3>Players affected</h3>
      ${affected.length ? `<div class="scroll"><table>
        <thead><tr><th class="l">Player</th><th class="l">Team</th><th class="l">Reason</th><th>Games missed</th><th class="l">Matches</th></tr></thead>
        <tbody>${affected.map(a => `<tr><td class="l name">${link(a.pid)}</td><td class="l">${a.sq ? team(a.sq.team) : ''}</td><td class="l">${a.out.map(e => `${esc(e.name)}${e.likely ? ' <span class="pill warn">likely</span>' : ''}`).join('<br>')}</td>
          <td>${a.games.length}</td><td class="l muted">${a.games.map(m => `${a.sq.team === m.home ? 'v' : '@'} ${m.home === a.sq.team ? m.away : m.home} ${shortDay(L.localDate(m.start))}`).join(', ')}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <p class="muted">Australia's Test squad misses the BBL for the whole series, not just Test days, until a player is released: since 2019/20, Test XI players have played almost no BBL games between Tests. "Likely" means the squad isn't named yet but the player is expected in it (from the last squad or reputable reporting), and those games still count as missed in the planner.</p>`;
  }

  // ---------- roles ----------
  function viewRoles(params) {
    const scope = params.get('scope') || 'all';
    const kind = params.get('kind') || '';
    const kinds = { '': 'Everything', transfer: 'Club moves', bat: 'Batting order', bowl: 'Bowling', note: 'News' };
    const mine = new Set(mySquad());
    const items = [
      ...D.roles.map(r => ({ ...r, group: r.kind.startsWith('bat') || r.kind === 'opener' ? 'bat' : r.kind.startsWith('bowl') ? 'bowl' : r.kind })),
      ...D.notes.map(n => ({ ...n, group: 'note' })),
    ].filter(i => (!kind || i.group === kind) && (scope === 'all' || mine.has(i.pid)))
      .sort((a, b) => b.date.localeCompare(a.date));
    const q = (k, v) => { const p = new URLSearchParams({ scope, kind }); p.set(k, v); return '#/roles?' + p; };
    $app.innerHTML = `
      <h2>Roles and news</h2>
      <div class="row" style="margin-bottom:10px">
        ${Object.entries(kinds).map(([k, label]) => `<a class="btn" href="${q('kind', k)}"><button class="${k === kind ? 'on' : ''}">${label}</button></a>`).join('')}
        <span style="flex:1"></span>
        <a href="${q('scope', scope === 'all' ? 'mine' : 'all')}"><button class="${scope === 'mine' ? 'on' : ''}">My squad only</button></a>
      </div>
      <p class="muted">Role shifts are detected automatically by comparing each player's last 3 games with their earlier games over the last 3 seasons.</p>
      <div class="card feed">${items.map(i => `<div class="item">
        <span class="date">${newsDay(i.date)}</span>
        <span>${i.team || (squadOf[i.pid] && squadOf[i.pid].team) ? team(i.team || squadOf[i.pid].team) : ''} ${i.pid ? `<b>${link(i.pid)}</b>` : ''} ${esc(i.text)}${source(i.source)}</span>
      </div>`).join('') || '<p class="muted">Nothing here yet.</p>'}</div>`;
  }

  // ---------- matches ----------
  const CA = 'https://apiv2.cricket.com.au/web/views/scorecard?jsconfig=eccn%3Atrue&format=json&fixtureId=';
  const FORECAST = 'https://api.open-meteo.com/v1/forecast?hourly=precipitation_probability,precipitation&timezone=GMT&forecast_days=16';
  const FORECAST_DAYS = 15;
  // Rain forecasts lose most of their skill after about a week.
  const EARLY_DAYS = 7;
  const CAPTAIN_KEY = 'scbbl-captain';
  const lazy = f => { let p; return () => p || (p = json(`data/${f}.json`)); };
  const climate = lazy('climate'), scoring = lazy('scoring'), idmap = lazy('idmap'), grounds = lazy('venues');
  const forecasts = {}, cards = {};
  let view = 0, timer = null;

  const roundOfMatch = m => L.roundOf(L.localDate(m.start), D.rounds.rounds);
  const roundName = r => (r ? (r.finals ? 'Finals' : `R${r.round}`) : '');
  // From the toss (~T-30) until well after the scheduled finish, allowing for delays.
  const near = m => Date.now() > Date.parse(m.start) - 90 * 60e3 && Date.now() < Date.parse(m.end) + 3 * 3600e3;

  const numOrNull = x => (x == null || !Number.isFinite(+x) ? null : +x);
  function forecast(v) {
    const k = `${v.lat},${v.lon}`;
    return forecasts[k] || (forecasts[k] = fetch(`${FORECAST}&latitude=${v.lat}&longitude=${v.lon}`)
      .then(r => (r.ok ? r.json() : null))
      .then(j => j && Object.fromEntries(j.hourly.time.map((t, i) => [t, { p: numOrNull(j.hourly.precipitation_probability[i]), mm: numOrNull(j.hourly.precipitation[i]) }])))
      .catch(() => null));
  }

  async function rainFor(m) {
    if (!m.venue || Date.parse(m.end) < Date.now()) return null;
    if (Date.parse(m.start) - Date.now() < FORECAST_DAYS * 864e5) {
      const f = await forecast(m.venue);
      const hours = f && L.windowHours(m.start, m.end).map(h => f[h] && { h, ...f[h] });
      const early = Date.parse(m.start) - Date.now() > EARLY_DAYS * 864e5;
      if (hours && hours.every(Boolean)) return { kind: 'forecast', early, hours, ...L.rainRisk(hours) };
    }
    const c = L.climateRisk((await climate())[m.id]);
    return c && { kind: 'climate', ...c };
  }

  const RAIN_CLS = { Low: 'ok', Med: 'warn', High: 'no' };
  function rainPill(r) {
    if (!r) return '';
    const [txt, title] = r.kind === 'forecast'
      ? [`${r.maxP}% · ${fix(r.mm)} mm${r.early ? ' · early' : ''}`, `Open-Meteo forecast over the match window: highest hourly chance of rain, and total rain.${r.early ? ` More than ${EARLY_DAYS} days out, so it may well change.` : ''}`]
      : [`${Math.round(100 * r.wet)}% hist.`, 'Share of the same window over the past 10 years (±3 days) with at least 1 mm of rain'];
    return `<span class="pill ${RAIN_CLS[r.level]}${r.early ? ' early' : ''}" title="${title}">Rain ${r.level}</span> <span class="muted">${txt}</span>`;
  }

  // cricket.com.au caches the scorecard for 30 s, so there's no point asking more often.
  function card(id) {
    const c = cards[id];
    if (c && Date.now() - c.t < 25e3) return c.p;
    const p = fetch(CA + id).then(r => {
      if (!r.ok) throw new Error(`cricket.com.au HTTP ${r.status}`);
      return r.json();
    });
    cards[id] = { t: Date.now(), p };
    p.catch(() => { delete cards[id]; });
    return p;
  }

  // Overs come newest first, 10 a page. Overs before the last one seen are final, so each poll only
  // refetches pages back to that over; a finished innings is never refetched.
  const COMMENTS = 'https://apiv2.cricket.com.au/web/views/comments?jsconfig=eccn%3Atrue&format=json';
  const byeCache = {};
  async function byes(id, c) {
    const innings = (c.fixture && c.fixture.innings) || [];
    const cache = byeCache[id] || (byeCache[id] = {});
    for (const [i, inn] of innings.entries()) {
      const k = cache[inn.inningNumber] || (cache[inn.inningNumber] = { overs: {}, seen: 0, done: false });
      if (k.done) continue;
      let url = `${COMMENTS}&fixtureId=${id}&inningNumber=${inn.inningNumber}`;
      let top = 0;
      while (url) {
        const j = await json(url);
        const overs = (j.inning && j.inning.overs) || [];
        for (const o of overs) k.overs[o.overNumber] = L.byeDots(o.balls);
        top = Math.max(top, ...overs.map(o => o.overNumber));
        const low = Math.min(...overs.map(o => o.overNumber));
        url = j.nextPage && overs.length && low > 1 && low > k.seen ? `https://apiv2.cricket.com.au/web${j.nextPage}&jsconfig=eccn%3Atrue` : null;
      }
      k.seen = top;
      k.done = !!(c.fixture && c.fixture.isCompleted) || i < innings.length - 1;
    }
    const out = {};
    for (const k of Object.values(cache)) for (const o of Object.values(k.overs)) for (const [b, n] of Object.entries(o)) out[b] = (out[b] || 0) + n;
    return out;
  }
  // The scorecard plus bye-dot counts; without the ball-by-ball the dots are CA's own (byes included).
  async function scored(id) {
    const c = await card(id);
    const b = await byes(id, c).catch(() => null);
    return { c, byes: b || {}, byesOk: !!b };
  }

  const teamCode = (c, m, teamId) => (teamId === (c.fixture || {}).homeTeamId ? m.home : m.away);
  function scoreText(c, m) {
    return ((c.fixture && c.fixture.innings) || [])
      .map(i => `${teamCode(c, m, i.battingTeamId)} ${i.runsScored}/${i.numberOfWicketsFallen} (${i.oversBowled})`).join(' · ');
  }
  function statusText(c) {
    const f = c.fixture || {};
    return f.resultText || (f.isLive || f.isInProgress ? 'Live' : f.tossResult || '');
  }

  function cardLines(s, m, ids, table) {
    const c = s.c;
    return L.caLines(c, s.byes).map(l => {
      const code = teamCode(c, m, l.team);
      return { ...l, code, pid: L.matchPid(l, ids, D.squads.teams[code] || []), sc: L.scPoints(l, table) };
    });
  }
  function captains() {
    try { return JSON.parse(localStorage.getItem(CAPTAIN_KEY)) || {}; } catch { return {}; }
  }
  function squadTotal(lines, cap) {
    const mine = new Set(mySquad());
    return lines.filter(l => mine.has(l.pid)).reduce((t, l) => t + l.sc * (l.pid === cap ? 2 : 1), 0);
  }

  function viewMatches(params) {
    const all = params.get('all') === '1';
    const list = D.fixture.slice().sort((a, b) => a.start.localeCompare(b.start))
      .filter(m => all || Date.parse(m.end) + 3 * 3600e3 > Date.now());
    $app.innerHTML = `
      <h2>Matches</h2>
      <div class="row" style="margin-bottom:10px"><a href="#/matches${all ? '' : '?all=1'}"><button class="${all ? 'on' : ''}">Show completed</button></a></div>
      <div class="card" id="alerts"></div>
      <p class="muted">Rain risk comes from the Open-Meteo forecast within ${FORECAST_DAYS} days of a match, marked early beyond ${EARLY_DAYS} days because it often changes. Before that it's how often the same window has been wet over the past 10 years. A venue pill marks a ground whose first innings have clearly run high or low, or where spinners have clearly out- or under-scored pacers, or been clearly more or less economical. Tap a match for the pitch history, team sheets and live SC points.</p>
      <div class="scroll"><table id="mtable">
        <thead><tr><th class="l">When (AEDT)</th><th class="l">Round</th><th class="l">Match</th><th class="l">Venue</th><th class="l">Rain</th><th class="l">Score</th></tr></thead>
        <tbody>${list.map(m => `<tr data-id="${m.id}">
          <td class="l">${esc(when(m.start))}</td><td class="l">${roundName(roundOfMatch(m))}</td>
          <td class="l name"><a href="#/match/${m.id}">${team(m.home)} v ${team(m.away)}</a> <span class="muted">${esc(m.name)}</span></td>
          <td class="l"><span class="muted">${esc(m.venue ? m.venue.city : 'TBC')}</span> <span class="pitch"></span></td><td class="l rain"></td><td class="l status"></td></tr>`).join('')
          || '<tr><td colspan="6" class="l muted">No matches left this season.</td></tr>'}</tbody></table></div>`;
    renderAlerts();
    const cell = (m, cls) => document.querySelector(`#mtable tr[data-id="${m.id}"] .${cls}`);
    grounds().then(V => {
      for (const m of list) { const el = m.venue && cell(m, 'pitch'); if (el) el.innerHTML = pitchPills(V.venues[m.venue.id]); }
    }).catch(() => {});
    for (const m of list) {
      rainFor(m).then(r => { const el = cell(m, 'rain'); if (el) el.innerHTML = rainPill(r); });
      if (near(m)) {
        card(m.id).then(c => {
          const el = cell(m, 'status');
          if (el) el.innerHTML = `${esc(scoreText(c, m))} <span class="muted">${esc(statusText(c))}</span>`;
        }).catch(() => {});
      }
    }
  }

  const PUSH_API = 'https://scbbl-notify.donkalot.workers.dev';
  const ALERTS_KEY = 'scbbl-alerts';
  const pushable = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const appleMobile = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

  function alertPrefs() {
    try { return JSON.parse(localStorage.getItem(ALERTS_KEY)); } catch { return null; }
  }
  function squadTeams() {
    const mine = new Set(mySquad());
    return L.TEAMS.filter(t => (D.squads.teams[t] || []).some(p => mine.has(p.pid)));
  }

  async function pushApi(path, body) {
    const blocked = new Error("Couldn't reach the alerts server. Some work and school networks block it, so try on mobile data or at home.");
    let r;
    try {
      r = await fetch(PUSH_API + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    } catch {
      throw blocked;
    }
    // Network filters answer in the server's place with a redirect to an HTML block page.
    const out = !r.redirected && /^application\/json/.test(r.headers.get('content-type') || '') ? await r.json().catch(() => null) : null;
    if (!out) throw blocked;
    if (!r.ok) throw new Error(`The alerts server said: ${out.error || r.status}.`);
    return [r.status, out];
  }

  // Reuses this browser's subscription unless it was made with a different server key.
  async function pushSubscription(reg, key) {
    const want = unb64u(key);
    let s = await reg.pushManager.getSubscription();
    const have = s && s.options && s.options.applicationServerKey && new Uint8Array(s.options.applicationServerKey);
    if (s && have && (have.length !== want.length || have.some((b, i) => b !== want[i]))) {
      await s.unsubscribe();
      s = null;
    }
    return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  }

  async function renderAlerts(note = '') {
    const el = document.getElementById('alerts');
    if (!el) return;
    const intro = `<b>Match alerts</b><p class="muted" style="margin:4px 0 8px">An hour before each match: start time, rain risk and unavailable squad players. At the toss: both XIs and who was left out.</p>`;
    if (!pushable()) {
      el.innerHTML = intro + (appleMobile()
        ? '<p style="margin:0">On iPhone or iPad, tap Share, then <b>Add to Home Screen</b>. Open SC BBL from the Home Screen and turn alerts on there. Needs iOS 16.4 or later.</p>'
        : '<p class="muted" style="margin:0">This browser can\'t receive push alerts.</p>');
      return;
    }
    if (Notification.permission === 'denied') {
      el.innerHTML = intro + '<p style="margin:0">Notifications are blocked for this site. Allow them in your browser\'s site settings, then reload this page.</p>';
      return;
    }
    el.innerHTML = intro;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    const prefs = alertPrefs();
    const on = !!(sub && prefs);
    if (on && prefs.endpoint !== sub.endpoint) {
      // The browser rotated the subscription; tell the server about the new one.
      pushApi('/subscribe', { subscription: sub.toJSON(), teams: prefs.teams })
        .then(() => localStorage.setItem(ALERTS_KEY, JSON.stringify({ ...prefs, endpoint: sub.endpoint }))).catch(() => {});
    }
    const sq = squadTeams();
    const picked = new Set(on ? prefs.teams : sq.length ? sq : ['all']);
    const box = (v, label) => `<label><input type="checkbox" value="${v}"${picked.has(v) ? ' checked' : ''}> ${label}</label>`;
    el.innerHTML = intro + `<div class="row" id="alert-teams">${box('all', 'All matches')}${L.TEAMS.map(t => box(t, team(t))).join('')}</div>
      <div class="row" style="margin-top:8px">
        ${on ? '<button id="alert-save">Save teams</button><button id="alert-off">Turn off</button>' : '<button class="on" id="alert-on">Turn on alerts</button>'}
        ${sq.length ? '<button id="alert-squad">Use my squad\'s teams</button>' : ''}
        <span class="pill${on ? ' ok' : ''}" id="alert-state">${on ? 'On' : 'Off'}</span>
      </div>
      <p class="muted" id="alert-msg" style="margin:6px 0 0"></p>`;
    const msg = t => { el.querySelector('#alert-msg').textContent = t; };
    msg(note);
    const boxes = [...el.querySelectorAll('#alert-teams input')];
    for (const b of boxes) {
      b.onchange = () => {
        if (!b.checked) return;
        for (const o of boxes) if ((b.value === 'all') !== (o.value === 'all')) o.checked = false;
      };
    }
    const chosen = () => boxes.filter(b => b.checked).map(b => b.value);
    const squadBtn = el.querySelector('#alert-squad');
    if (squadBtn) squadBtn.onclick = () => { for (const b of boxes) b.checked = sq.includes(b.value); };

    const enable = async () => {
      const teams = chosen();
      if (!teams.length) return msg('Pick "All matches" or at least one team.');
      // Ask first, while the click still counts as a user gesture (Safari requires it).
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return renderAlerts(perm === 'denied' ? '' : 'Alerts need permission to show notifications.');
      msg('Turning on…');
      try {
        const [, { key }] = await pushApi('/vapid');
        if (typeof key !== 'string') throw new Error('The alerts server sent no key.');
        const s = await pushSubscription(reg, key);
        const [status, out] = await pushApi('/subscribe', { subscription: s.toJSON(), teams });
        localStorage.setItem(ALERTS_KEY, JSON.stringify({ endpoint: s.endpoint, teams: out.teams }));
        renderAlerts(status === 201 ? 'Alerts are on. A confirmation notification should arrive now.' : 'Saved.');
      } catch (e) {
        msg(e.message || String(e));
      }
    };
    const onBtn = el.querySelector('#alert-on') || el.querySelector('#alert-save');
    onBtn.onclick = enable;
    const offBtn = el.querySelector('#alert-off');
    if (offBtn) {
      offBtn.onclick = async () => {
        const { endpoint, keys } = sub.toJSON();
        await sub.unsubscribe().catch(() => {});
        localStorage.removeItem(ALERTS_KEY);
        const told = await pushApi('/unsubscribe', { endpoint, auth: keys && keys.auth }).then(() => true, () => false);
        renderAlerts(told ? 'Alerts are off.' : 'Alerts are off on this device.');
      };
    }
  }

  function renderRain(r) {
    const el = document.getElementById('rain');
    if (!el || !r) return;
    if (r.kind === 'climate') {
      el.innerHTML = `<div class="card">${rainPill(r)}<p class="muted" style="margin:6px 0 0">Too far out for a forecast. Over the past 10 years (±3 days), ${Math.round(100 * r.wet)}% of these match windows had at least 1 mm of rain and ${Math.round(100 * r.heavy)}% had 5 mm or more.</p></div>`;
      return;
    }
    const hour = h => new Date(Date.parse(h + ':00Z') - 3600e3).toLocaleTimeString('en-AU', { timeZone: 'Australia/Sydney', hour: 'numeric' });
    el.innerHTML = `<div class="card">${rainPill(r)}
      <div class="scroll" style="margin-top:6px"><table><tbody>
        <tr><th class="l">From (AEDT)</th>${r.hours.map(h => `<th>${esc(hour(h.h))}</th>`).join('')}</tr>
        <tr><td class="l muted">Chance of rain</td>${r.hours.map(h => `<td class="${h.p >= 60 ? 'g0' : h.p >= 30 ? 'gx' : ''}">${h.p ?? '–'}%</td>`).join('')}</tr>
        <tr><td class="l muted">Rain (mm)</td>${r.hours.map(h => `<td>${fix(h.mm)}</td>`).join('')}</tr>
      </tbody></table></div><p class="muted" style="margin:6px 0 0">Open-Meteo forecast at the ground.</p></div>`;
  }

  const LEAN = { batting: ['ok', 'Batting-friendly'], bowling: ['warn', 'Bowling-friendly'] };
  const SPIN_LEAN = { spin: 'Spin-friendly', pace: 'Pace-friendly' };
  const ECON_LEAN = { spin: 'Spinners economical', pace: 'Pacers economical' };
  const PITCH_NEWS_DAYS = 60;
  function pitchPills(v) {
    if (!v) return '';
    const h = v.hist, n = v.now, sp = v.spin;
    const lean = h && LEAN[h.lean];
    const spin = sp && SPIN_LEAN[sp.lean], econ = sp && ECON_LEAN[sp.econ_lean];
    const fresh = v.notes.some(x => Date.now() - Date.parse(x.date) < PITCH_NEWS_DAYS * 864e5);
    return [
      lean && `<span class="pill ${lean[0]}" title="First innings ${h.diff > 0 ? '+' : ''}${fix(h.diff, 0)} runs on the league average over ${esc(h.n)} full games">${lean[1]}</span>`,
      spin && `<span class="pill" title="Spinners ${fix(sp.spin)} and pacers ${fix(sp.pace)} SC points an over here over ${esc(sp.n)} games">${spin}</span>`,
      econ && `<span class="pill" title="Spinners went for ${fix(sp.econ_spin)} and pacers ${fix(sp.econ_pace)} runs an over here over ${esc(sp.n)} games">${econ}</span>`,
      n && n.changed && `<span class="pill" title="This season's first innings here are ${esc(n.changed)} than this ground's usual">${n.changed === 'higher' ? 'Scoring up' : 'Scoring down'} this season</span>`,
      fresh && '<span class="pill">Pitch news</span>',
    ].filter(Boolean).join(' ');
  }

  function pitchCard(m, V) {
    const v = m.venue && V.venues[m.venue.id];
    if (!v) return '';
    const h = v.hist, n = v.now;
    const runs = d => `${d >= 0 ? '+' : '−'}${fix(Math.abs(d), 0)}`;
    const games = k => `${esc(k)} full game${k === 1 ? '' : 's'}`;
    const span = V.window ? `${esc(V.window[0])}–${esc(V.window[1])}` : 'recent seasons';
    const verdict = !h ? '' : h.lean === 'even' ? 'no clear lean either way' : h.lean ? `${esc(h.lean)}-friendly` : 'too few games to call';
    return `<div class="card"><b>Pitch</b> ${pitchPills(v)}
      <p style="margin:6px 0 0">${h
        ? `First innings here averaged <b>${esc(h.par)}</b> over ${games(h.n)} in ${span}, ${runs(h.diff)} runs on the league in the same seasons: ${verdict}.`
        : `No full BBL games here in ${span}, so there's nothing to go on.`}</p>
      ${h ? `<p class="muted" style="margin:4px 0 0">${h.seasons.map(s => `${esc(s.s)}: ${esc(s.par)} (${esc(s.n)})`).join(' · ')}</p>` : ''}
      <p style="margin:6px 0 0">${n
        ? `This season (${esc(V.season)}): <b>${esc(n.par)}</b> over ${games(n.n)}, ${runs(n.diff)} on the league${n.changed ? `. That's ${esc(n.changed)} than usual here, by more than chance would explain` : h && h.lean ? ', in line with its usual' : ''}.`
        : `No full games here yet this season (${esc(V.season)}). This updates daily as results come in.`}</p>
      ${spinLine(v.spin, V, span)}
      ${v.notes.length ? `<div class="feed" style="margin-top:6px">${v.notes.map(x => `<div class="item"><span class="date">${newsDay(x.date)}</span><span>${esc(x.text)}${source(x.source)}</span></div>`).join('')}</div>` : ''}
      <p class="muted" style="margin:6px 0 0">Full games only: rain-shortened first innings are left out. This is background, not a predictor. Over 15 BBL seasons a ground's average hasn't predicted its next games, not even later in the same season, and a ground's spin gap hasn't repeated either. Spin against pace counts bowling points only, using cricket.com.au's bowler types. Economy feeds SC points only through the economy bands; most bowling points come from wickets. Reported pitch changes, like a re-laid square or new drop-in pitches, are listed here.</p></div>`;
  }

  function spinLine(sp, V, span) {
    if (!sp) return `<p style="margin:6px 0 0">Spin against pace: no games here in ${span} where both bowled at least 3 overs.</p>`;
    const L = V.spin;
    const verdict = sp.lean === 'even' ? 'no clear lean either way' : sp.lean ? `${esc(sp.lean)}-friendly` : 'too few games to call';
    const econVerdict = sp.econ_lean === 'even' ? 'no clear lean either way' : sp.econ_lean ? `${sp.econ_lean === 'spin' ? 'spinners' : 'pacers'} economical here` : 'too few games to call';
    return `<p style="margin:6px 0 0">Spin against pace: spinners scored <b>${fix(sp.spin)}</b> SC points an over here and pacers <b>${fix(sp.pace)}</b>, over ${esc(sp.n)} game${sp.n === 1 ? '' : 's'} (league ${fix(L.spin)} and ${fix(L.pace)}). That's ${sp.diff >= 0 ? '+' : '−'}${fix(Math.abs(sp.diff))} an over for spin on the league's gap: ${verdict}.</p>
      <p style="margin:6px 0 0">Economy: spinners went for <b>${fix(sp.econ_spin)}</b> an over here and pacers <b>${fix(sp.econ_pace)}</b> (league ${fix(L.econ_spin)} and ${fix(L.econ_pace)}). Spin was ${fix(Math.abs(sp.econ_diff))} runs an over ${sp.econ_diff >= 0 ? 'tighter' : 'looser'} than the league's gap: ${econVerdict}.</p>`;
  }

  function teamSheets(m) {
    const mine = new Set(mySquad());
    return `<div class="card"><b>XIs aren't named yet.</b> They appear at the toss, about 30 minutes before the start. Until then, here are the squads.</div>
      <div class="stats">${[m.home, m.away].filter(t => D.squads.teams[t]).map(t => `<div class="stat">${team(t)} <span class="muted">squad</span>
        ${D.squads.teams[t].map(r => `<div class="${mine.has(r.pid) ? 'mine' : ''}">${link(r.pid)}${r.c ? ' <span class="pill">C</span>' : ''}${r.os ? ` <span class="pill os">${esc(r.os)}</span>` : ''}</div>`).join('')}</div>`).join('')}</div>`;
  }

  function xiTable(lines, t, cap, roundNo, live) {
    const mine = new Set(mySquad());
    const rows = lines.filter(l => l.code === t).sort((a, b) => (a.bat_pos ?? 99) - (b.bat_pos ?? 99));
    const inXI = new Set(rows.map(l => l.pid));
    const out = (D.squads.teams[t] || []).filter(r => !inXI.has(r.pid));
    const badge = (on, s) => (on ? ` <span class="pill">${s}</span>` : '');
    return `<h3>${team(t)} XI</h3><div class="scroll"><table class="pin">
      <thead><tr><th class="l">Player</th><th></th><th>Bat</th><th>4s/6s</th><th>SR</th><th class="l">Out</th><th>Bowl</th><th>Dots</th><th>Econ</th><th>Field</th><th>SC</th></tr></thead>
      <tbody>${rows.map(l => {
        const isCap = l.pid && l.pid === cap;
        return `<tr class="${mine.has(l.pid) ? 'mine' : ''}">
        <td class="l name">${l.pid ? link(l.pid) : esc(l.name)}${badge(l.captain, 'capt')}${badge(l.keeper, 'WK')}${badge(l.db, 'DB')}${badge(l.df, 'DF')}</td>
        <td>${mine.has(l.pid) ? `<button class="cap${isCap ? ' on' : ''}" data-cap="${esc(l.pid)}" title="${isCap ? 'Remove as' : 'Make'} my captain for ${roundNo ? 'round ' + roundNo : 'this round'} (double points)">C</button>` : ''}</td>
        <td>${l.batted ? `${l.r}${l.out ? '' : '*'} (${l.bf})${live && l.batting ? ' <span class="pill ok">in</span>' : ''}` : ''}</td>
        <td>${l.batted ? `${l.f4}/${l.s6}` : ''}</td><td>${l.bf ? fix(100 * l.r / l.bf, 0) : ''}</td>
        <td class="l muted" style="white-space:normal;min-width:120px">${esc(l.how)}</td>
        <td>${l.lb ? `${L.overs(l.lb)}-${l.mdn}-${l.rc}-${l.wk}` : ''}</td><td>${l.lb ? l.dots : ''}</td><td>${l.lb ? fix(6 * l.rc / l.lb, 2) : ''}</td>
        <td>${[l.ct && `${l.ct}ct`, l.st && `${l.st}st`, l.ro && `${l.ro}ro`].filter(Boolean).join(' ')}</td>
        <td class="sc"><b>${isCap ? 2 * l.sc : l.sc}</b>${isCap ? ' <span class="muted">×2</span>' : ''}</td></tr>`;
      }).join('')}</tbody></table></div>
      ${out.length ? `<p class="muted">Not in the XI: ${out.map(r => `${mine.has(r.pid) ? '<span class="pill no">' : ''}${esc(r.n)}${mine.has(r.pid) ? '</span>' : ''}`).join(', ')}</p>` : ''}`;
  }

  async function viewMatch(id) {
    const m = D.fixture.find(x => String(x.id) === id);
    if (!m) {
      $app.innerHTML = `<div class="card"><h2>Match not found</h2><a href="#/matches">Back to matches</a></div>`;
      return;
    }
    const token = view;
    const r = roundOfMatch(m);
    const rkey = r ? String(r.round) : 'x';
    $app.innerHTML = `
      <p><a href="#/matches">← Matches</a></p>
      <div class="row"><h2 style="margin:0">${team(m.home)} v ${team(m.away)}</h2><span class="muted">${esc(m.name)}${r ? ` · ${r.finals ? 'Finals' : 'Round ' + r.round}` : ''}</span></div>
      <p class="muted">${esc(when(m.start))} AEDT · ${esc(m.venue ? `${m.venue.name}, ${m.venue.city}` : 'Venue TBC')}</p>
      <div id="rain"></div>
      <div id="pitch"></div>
      <div id="live"><p class="muted">Loading the scorecard…</p></div>`;
    rainFor(m).then(x => { if (token === view) renderRain(x); });
    grounds().then(V => { const el = document.getElementById('pitch'); if (el && token === view) el.innerHTML = pitchCard(m, V); }).catch(() => {});
    const [table, ids] = await Promise.all([scoring(), idmap()]);
    // The rest of the round: started matches only. Finished ones are fetched once, live ones every poll.
    const others = D.fixture.filter(x => x.id !== m.id && roundOfMatch(x) === r && r && Date.parse(x.start) < Date.now());
    const done = {};
    let last = null;

    async function roundTotal(lines, cap) {
      let t = squadTotal(lines, cap);
      for (const x of others) {
        const p = !near(x) && done[x.id] ? done[x.id] : (done[x.id] = scored(x.id).catch(() => null));
        const sx = await p;
        if (sx) t += squadTotal(cardLines(sx, x, ids, table), cap);
      }
      return t;
    }

    function draw(s) {
      const el = document.getElementById('live');
      if (!el || token !== view) return;
      const c = s.c;
      const lines = cardLines(s, m, ids, table);
      const cap = captains()[rkey];
      const score = scoreText(c, m), status = statusText(c);
      el.innerHTML = `
        ${score || status ? `<div class="card"><b>${esc(score)}</b> <span class="muted">${esc(status)}</span></div>` : ''}
        ${lines.length ? `
          <div class="stats"><div class="stat"><span class="muted">My squad, this match</span><b id="mtotal">${squadTotal(lines, cap)}</b></div>
            <div class="stat"><span class="muted">My squad, ${r ? (r.finals ? 'finals' : 'round ' + r.round) : 'round'} so far</span><b id="rtotal">…</b></div></div>
          ${[m.home, m.away].map(t => xiTable(lines, t, cap, r && r.round, !(c.fixture && c.fixture.isCompleted))).join('')}
          <p class="muted">Unofficial: SC points computed from the cricket.com.au scorecard with the published scoring table. The official SuperCoach score can differ. A run-out is credited in full to the one fielder cricket.com.au names.${s.byesOk ? '' : " Couldn't load the ball-by-ball, so bowlers' dot balls include byes and leg-byes and may score a little high."}${near(m) && !(c.fixture && c.fixture.isCompleted) ? ' Updates every 30 seconds.' : ''}</p>`
        : teamSheets(m)}`;
      if (lines.length) {
        roundTotal(lines, cap).then(t => { const x = document.getElementById('rtotal'); if (x && token === view) x.textContent = t; });
      }
    }

    async function tick() {
      if (token !== view) return;
      if (!last || document.visibilityState === 'visible') {
        try {
          last = await scored(m.id);
          draw(last);
        } catch (err) {
          const el = document.getElementById('live');
          if (el && !last && token === view) el.innerHTML = `<div class="card">Couldn't load the scorecard from cricket.com.au (${esc(err.message)}).${near(m) ? ' Retrying every 30 seconds.' : ''}</div>`;
        }
      }
      if (token === view && near(m) && !(last && last.c.fixture && last.c.fixture.isCompleted)) timer = setTimeout(tick, 30e3);
    }

    $app.onclick = e => {
      const b = e.target.closest('[data-cap]');
      if (!b || !last) return;
      const caps = captains();
      if (caps[rkey] === b.dataset.cap) delete caps[rkey]; else caps[rkey] = b.dataset.cap;
      localStorage.setItem(CAPTAIN_KEY, JSON.stringify(caps));
      draw(last);
    };
    await tick();
  }

  // Sends the page name only; the rest of the hash can hold a SuperCoach team.
  const PAGES = ['players', 'player', 'planner', 'team', 'availability', 'matches', 'match', 'roles'];
  let uncounted = [];
  function countVisit(page) {
    if (location.hostname !== 'bbl.fantasyplanner.au') return;
    const path = '/' + page;
    if (window.goatcounter && window.goatcounter.count) return window.goatcounter.count({ path });
    uncounted.push(path);
    if (document.getElementById('goatcounter')) return;
    const s = document.createElement('script');
    s.id = 'goatcounter';
    s.async = true;
    s.src = 'goatcounter.js';
    s.dataset.goatcounter = 'https://scbbl.goatcounter.com/count';
    s.dataset.goatcounterSettings = JSON.stringify({ no_onload: true });
    s.onload = () => {
      if (window.goatcounter && window.goatcounter.count) uncounted.forEach(p => window.goatcounter.count({ path: p }));
      uncounted = [];
    };
    document.head.appendChild(s);
  }

  // ---------- router ----------
  async function route() {
    const token = ++view;
    clearTimeout(timer);
    $app.onclick = null;
    const [path, query] = (location.hash || '#/').slice(1).split('?');
    const params = new URLSearchParams(query || '');
    const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
    countVisit(PAGES.includes(parts[0]) ? parts[0] : 'players');
    const tab = { player: 'players', match: 'matches' }[parts[0]] || parts[0] || 'players';
    document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
    try {
      if (parts[0] === 'player' && parts[1]) return await viewPlayer(parts[1]);
      if (parts[0] === 'matches') return viewMatches(params);
      if (parts[0] === 'match' && parts[1]) return await viewMatch(parts[1]);
      if (parts[0] === 'planner') return viewPlanner(params);
      if (parts[0] === 'team') return viewTeam(params);
      if (parts[0] === 'availability') return viewAvailability();
      if (parts[0] === 'roles') return viewRoles(params);
      return viewPlayers(params);
    } catch (err) {
      if (token !== view) return;
      $app.innerHTML = `<div class="card"><h2>Something went wrong</h2><p>${esc(err.message)}</p><a href="#/players">Back to players</a></div>`;
      console.error(err);
    }
  }

  async function init() {
    const files = ['players', 'fixture', 'squads', 'rounds', 'availability', 'roles', 'notes', 'meta'];
    const loaded = await Promise.all([...files.map(f => json(`data/${f}.json`)), json('data/sc.json').catch(() => null)]);
    files.forEach((f, i) => { D[f] = loaded[i]; });
    D.sc = loaded[files.length];
    seasons = D.meta.seasons.slice().sort();
    current = L.seasonOf(L.localDate(D.fixture.map(m => m.start).sort()[0]));
    projCache = {};
    leagueRounds = D.rounds.rounds.filter(r => !r.finals);
    grid = L.teamRounds(D.fixture, leagueRounds);
    squadOf = {};
    for (const [t, rows] of Object.entries(D.squads.teams)) for (const r of rows) squadOf[r.pid] = { ...r, team: t };
    document.getElementById('built').textContent = `data ${D.meta.built.slice(0, 10)}`;
    window.addEventListener('hashchange', () => { window.scrollTo(0, 0); route(); });
    route();
  }

  init().catch(err => {
    $app.innerHTML = `<div class="card"><h2>Couldn't load the data</h2><p>${esc(err.message)}</p></div>`;
    console.error(err);
  });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
})();
