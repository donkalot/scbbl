"""SuperCoach JSON saved by hand from a logged-in browser -> data/sc.json and, once complete, official rounds."""
import json
import math
import re
from datetime import datetime, timedelta, timezone

from .common import CURATED
from .squads import _key

RAW = CURATED / 'sc_raw'
SC_TEAMS = {'ADL': 'STR', 'BNE': 'HEA', 'HOB': 'HUR', 'MLR': 'REN', 'MLS': 'STA', 'PER': 'SCO', 'SY6': 'SIX', 'SYT': 'THU'}
AEDT = timezone(timedelta(hours=11))


def _load(path):
    return json.loads(path.read_text(encoding='utf-8'))


def _round_files(prefix):
    files = {}
    for p in RAW.glob(f'{prefix}*.json'):
        m = re.fullmatch(rf'{prefix}(?:-round(\d+))?\.json', p.name)
        if m:
            files[int(m.group(1) or 0)] = p
    return dict(sorted(files.items()))


def rules(settings, sc_matches):
    g, c = settings['game'], settings['competition']
    return {
        'cap': g['starting_salarycap'],
        'squad': g['max_players_for_team'],
        'active': g['max_active_players_for_team'],
        # Only the best this-many on-field scores count each round.
        'scoring': g['competitions'][0]['available_field_layout'][0]['limit_scoring_players'],
        'positions': {p['id']: {'squad': p['max_players'], 'active': p['active_max_players']} for p in g['positions']},
        'trades_round': g['game_max_changes'],
        'trades_total': g['game_max_total_changes'],
        'boosts': g['max_boosts'],
        'emergencies': g['game_num_emergencies'],
        'rounds': g['final_scoring_round'],
        'finals_round': g['game_finals_round'],
        'lockout': first_lockout(settings, sc_matches),
    }


def first_lockout(settings, sc_matches):
    c = settings['competition']
    if not c['current_round']:
        return c['lockout_start']
    # Once round 1 is under way SC's lockout_start is the next round's, so take round 1's first kickoff.
    return min((m['kickoff'] for m in sc_matches if m['round'] == 1), key=datetime.fromisoformat, default=None)


def match_players(sc_players, squads, name_map):
    """SC player -> squad pid by team and name. Returns (pid -> SC player, problems)."""
    index = {(team, _key(r['n'])): r['pid'] for team, rs in squads['teams'].items() for r in rs}
    out, problems = {}, []
    for p in sc_players:
        team = SC_TEAMS.get(p['team']['abbrev'])
        full = f"{p['first_name']} {p['last_name']}"
        pid = index.get((team, _key(name_map.get(full, full))))
        if not pid:
            problems.append(f'SC player {team} {full} is not in curated/squads.json '
                            '(add them, or map the SC name in curated/sc_names.json)')
        elif pid in out:
            problems.append(f'two SC players match {team} {full}')
        else:
            out[pid] = p
    return out, problems


def player_row(p, next_round=None):
    st = max(p['player_stats'], key=lambda s: s['round'])
    row = {
        'id': p['id'],
        'pos': [x['position'] for x in sorted(p['positions'], key=lambda x: x['sort'])],
        'price': st['price'],
        'own': round(st['owned'], 1) if st.get('owned') is not None else None,
    }
    # The season's change, not the round's: a new round's price_change is 0 until that round's games are scored.
    if st.get('total_price_change'):
        row['chg'] = st['total_price_change']
    if st['total_games']:
        row['g'], row['pts'] = st['total_games'], st['total_points']
    if p['previous_games']:
        row['prev'] = [p['previous_games'], p['previous_total']]
    # SC also puts team-sheet selection and byes here. Being picked isn't a warning, the site shows byes from
    # the fixture, and "the upcoming round" goes stale once that round is played, so it's named.
    status = p['injury_suspension_status']
    if status == 'NotPlayingNextRound' and next_round:
        row['inj'] = f'Not selected for round {next_round}'
    elif status and status not in ('PlayingNextRound', 'Bye'):
        row['inj'] = p['injury_suspension_status_text'] or status
    return row


def rounds_from(sc_matches, fixture):
    """SC fixture -> round date ranges. Every SC match must line up with a CA fixture by kickoff and teams.
    SuperCoach doesn't score the finals, so they're added as one finals round after its last."""
    by_start = {}
    for m in fixture:
        by_start.setdefault(m['start'], []).append(m)
    rounds, problems, seen = {}, [], set()
    for s in sc_matches:
        utc = datetime.fromisoformat(s['kickoff']).astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        teams = {SC_TEAMS.get((s.get(k) or {}).get('abbrev')) for k in ('team1', 'team2')} - {None}
        cands = [m for m in by_start.get(utc, []) if not teams or teams <= {m['home'], m['away']}]
        if len(cands) != 1:
            problems.append(f"SC round {s['round']} match {s['kickoff']} {'/'.join(sorted(teams))} "
                            f'has {len(cands)} CA fixture matches')
            continue
        seen.add(cands[0]['id'])
        day = datetime.fromisoformat(s['kickoff']).astimezone(AEDT).date().isoformat()
        r = rounds.setdefault(s['round'], {'round': s['round'], 'start': day, 'end': day, 'stages': set()})
        r['start'], r['end'] = min(r['start'], day), max(r['end'], day)
        r['stages'].add(cands[0]['stage'])
    out = []
    for n in sorted(rounds):
        r = rounds[n]
        stages = r.pop('stages')
        out.append(r | ({'finals': True} if 'league' not in stages else {}))
        if 'league' in stages and len(stages) > 1:
            problems.append(f'SC round {n} mixes league and finals matches')
    for a, b in zip(out, out[1:]):
        if b['start'] <= a['end']:
            problems.append(f"SC rounds {a['round']} and {b['round']} overlap ({a['end']} / {b['start']})")
    complete = not problems and seen >= {m['id'] for m in fixture if m['stage'] == 'league'}
    finals = sorted(datetime.fromisoformat(m['start']).astimezone(AEDT).date().isoformat()
                    for m in fixture if m['id'] not in seen)
    if complete and finals:
        out.append({'round': out[-1]['round'] + 1, 'start': finals[0], 'end': finals[-1], 'finals': True})
    return out, complete, problems


def build(squads, fixture, draft):
    """Returns (sc.json payload or None, official rounds or None, problems, notes for the build log)."""
    players_files = _round_files('players')
    if not (RAW / 'settings.json').exists() or not players_files:
        return None, None, [], ['no SuperCoach snapshot saved yet']
    settings = _load(RAW / 'settings.json')
    sc_players = _load(list(players_files.values())[-1])
    names_path = CURATED / 'sc_names.json'
    name_map = _load(names_path) if names_path.exists() else {}
    matched, problems = match_players(sc_players, squads, name_map)
    in_sc = set(matched)
    notes = [f"in our squads but not in SuperCoach: {team} {r['n']}"
             for team, rs in squads['teams'].items() for r in rs if r['pid'] not in in_sc]

    sc_matches = [m for p in _round_files('fixture').values() for m in _load(p)]
    by_id = {m['id']: m for m in sc_matches}
    rounds, complete, round_problems = rounds_from(list(by_id.values()), fixture)
    problems += round_problems
    if not complete:
        drafted = {r['round']: r for r in draft['rounds']}
        for r in rounds:
            d = drafted.get(r['round'], {})
            if (d.get('start'), d.get('end')) != (r['start'], r['end']):
                problems.append(f"SC round {r['round']} is {r['start']} to {r['end']}, but curated/rounds.json "
                                f"has {d.get('start')} to {d.get('end')}")
        notes.append(f'SuperCoach fixture covers {len(by_id)} of {sum(m["stage"] == "league" for m in fixture)} league matches, so the draft rounds stay')

    stats = [s for p in sc_players for s in p['player_stats']]
    updated = max(s['updated_at'] for s in stats)
    sc = {
        'round': max(s['round'] for s in stats),
        'updated': datetime.fromisoformat(updated).astimezone(timezone.utc).isoformat(timespec='seconds'),
        'rules': rules(settings, list(by_id.values())),
        'players': {pid: player_row(p, settings['competition'].get('next_round')) for pid, p in sorted(matched.items())},
    }
    if not sc['rules']['lockout']:
        problems.append('SuperCoach is past round 1 but its fixture has no round 1 kickoff to date the first lockout')
    problems += check_plain(sc)
    official = {'draft': False, 'source': 'SuperCoach real_fixture', 'rounds': rounds} if complete else None
    return sc, official, problems, notes


def _int(v):
    return type(v) is int


def check_plain(sc):
    """The site puts these SC numbers and position codes into its HTML unescaped, so they must stay plain."""
    r = sc['rules']
    bad = [f'round {sc["round"]!r}'] if not _int(sc['round']) else []
    # A null scoring limit means every on-field player counts; the site falls back to `active`.
    bad += [f'rules.{k} {v!r}' for k, v in r.items()
            if k not in ('positions', 'lockout') and not _int(v) and not (k == 'scoring' and v is None)]
    for p, n in r['positions'].items():
        if not re.fullmatch(r'[A-Z]{2,4}', p) or not (_int(n['squad']) and _int(n['active'])):
            bad.append(f'position {p!r} {n!r}')
    for pid, row in sc['players'].items():
        ok = (_int(row['id']) and all(p in r['positions'] for p in row['pos'])
              and all(_int(row[k]) for k in ('price', 'chg', 'g', 'pts') if k in row)
              and (row['own'] is None or (type(row['own']) in (int, float) and math.isfinite(row['own'])))
              and ('prev' not in row or (len(row['prev']) == 2 and all(map(_int, row['prev'])))))
        if not ok:
            bad.append(f'player {pid} {row!r}')
    return [f'SuperCoach value is not a plain number or code: {b}' for b in bad]
