import json
import re
import statistics
from collections import Counter

import pytest

from pipeline import sc_import
from pipeline.common import CURATED, DATA, ROOT

SQUADS = {'teams': {'SIX': [{'pid': 'od', 'n': 'Oliver Davies'}, {'pid': 'ss', 'n': 'Steve Smith'}],
                    'STR': [{'pid': 'ac', 'n': 'Alex Carey'}]}}


def _sc(first, last, team, **kw):
    return {'id': kw.get('id', 1), 'first_name': first, 'last_name': last, 'team': {'abbrev': team},
            'positions': [{'position': 'BAT', 'sort': 2}, {'position': 'WKP', 'sort': 1}],
            'previous_games': 3, 'previous_total': 166, 'injury_suspension_status': None,
            'player_stats': [{'round': 1, 'price': 137200, 'price_change': 0, 'owned': 2.56076,
                              'total_games': 0, 'total_points': 0, 'updated_at': '2026-10-23T00:42:08+11:00'}]}


def test_match_players_by_team_and_alias():
    got, problems = sc_import.match_players([_sc('Ollie', 'Davies', 'SY6'), _sc('Alex', 'Carey', 'ADL')], SQUADS, {})
    assert set(got) == {'od', 'ac'} and problems == []


def test_unknown_or_wrong_team_player_is_a_problem_until_mapped():
    _, problems = sc_import.match_players([_sc('Alex', 'Carey', 'SY6')], SQUADS, {})
    assert len(problems) == 1 and 'SIX Alex Carey' in problems[0]
    got, problems = sc_import.match_players([_sc('Steven', 'Smith', 'SY6')], SQUADS, {'Steven Smith': 'Steve Smith'})
    assert set(got) == {'ss'} and problems == []


def test_player_row():
    assert sc_import.player_row(_sc('Alex', 'Carey', 'ADL')) == {
        'id': 1, 'pos': ['WKP', 'BAT'], 'price': 137200, 'own': 2.6, 'prev': [3, 166]}
    moved = _sc('Alex', 'Carey', 'ADL')
    moved['player_stats'].append(moved['player_stats'][0] | {'round': 2, 'price': 146900, 'price_change': 0, 'total_price_change': 9700})
    assert sc_import.player_row(moved)['chg'] == 9700
    moved['player_stats'].append(moved['player_stats'][0] | {'round': 3, 'price': 151900, 'price_change': 5000, 'total_price_change': 14700})
    assert sc_import.player_row(moved)['chg'] == 14700
    picked = _sc('Alex', 'Carey', 'ADL') | {'injury_suspension_status': 'PlayingNextRound', 'injury_suspension_status_text': 'Selected in starting line up'}
    assert 'inj' not in sc_import.player_row(picked)
    bye = picked | {'injury_suspension_status': 'Bye', 'injury_suspension_status_text': 'Bye Next Round'}
    assert 'inj' not in sc_import.player_row(bye, 5)
    hurt = picked | {'injury_suspension_status': 'Injured', 'injury_suspension_status_text': 'Hamstring'}
    assert sc_import.player_row(hurt, 5)['inj'] == 'Hamstring'
    dropped = picked | {'injury_suspension_status': 'NotPlayingNextRound', 'injury_suspension_status_text': 'Not selected to play in the upcoming round'}
    assert sc_import.player_row(dropped, 4)['inj'] == 'Not selected for round 4'
    assert sc_import.player_row(dropped)['inj'] == 'Not selected to play in the upcoming round'


def test_the_saved_price_changes_are_the_seasons():
    first ={p['id']: min(p['player_stats'], key=lambda s: s['round'])['price']
             for p in json.loads((CURATED / 'sc_raw' / 'players-round1.json').read_text(encoding='utf-8'))}
    rows = json.loads((DATA / 'sc.json').read_text(encoding='utf-8'))['players'].values()
    moved = [r for r in rows if r.get('chg')]
    assert len(moved) >= 50
    assert all(r['chg'] == r['price'] - first[r['id']] for r in moved if r['id'] in first)


FIXTURE = [
    {'id': 1, 'stage': 'league', 'start': '2026-12-12T09:10:00Z', 'home': 'REN', 'away': 'SCO'},
    {'id': 2, 'stage': 'league', 'start': '2026-12-15T08:15:00Z', 'home': 'HEA', 'away': 'SIX'},
    {'id': 3, 'stage': 'final', 'start': '2027-01-26T08:15:00Z', 'home': None, 'away': None},
]


def _m(round_, kickoff, t1=None, t2=None):
    return {'round': round_, 'kickoff': kickoff, 'team1': t1 and {'abbrev': t1}, 'team2': t2 and {'abbrev': t2}}


def test_rounds_from_sc_fixture_add_the_unscored_finals():
    sc = [_m(1, '2026-12-12T20:10:00+11:00', 'MLR', 'PER'), _m(1, '2026-12-15T19:15:00+11:00', 'BNE', 'SY6')]
    rounds, complete, problems = sc_import.rounds_from(sc, FIXTURE)
    assert problems == [] and complete
    assert rounds == [{'round': 1, 'start': '2026-12-12', 'end': '2026-12-15'},
                      {'round': 2, 'start': '2027-01-26', 'end': '2027-01-26', 'finals': True}]
    rounds, complete, _ = sc_import.rounds_from(sc[:1], FIXTURE)
    assert not complete and len(rounds) == 1


def test_a_saved_sc_round_must_agree_with_the_draft(tmp_path, monkeypatch):
    monkeypatch.setattr(sc_import, 'RAW', tmp_path)
    (tmp_path / 'settings.json').write_text(json.dumps(json.loads((sc_import.CURATED / 'sc_raw' / 'settings.json').read_text(encoding='utf-8'))))
    (tmp_path / 'players-round1.json').write_text(json.dumps([_sc('Alex', 'Carey', 'ADL')]))
    (tmp_path / 'fixture-round1.json').write_text(json.dumps([_m(1, '2026-12-12T20:10:00+11:00', 'MLR', 'PER') | {'id': 7}]))
    draft = {'rounds': [{'round': 1, 'start': '2026-12-12', 'end': '2026-12-12'}]}
    _, official, problems, _ = sc_import.build(SQUADS, FIXTURE, draft)
    assert official is None and problems == []
    draft['rounds'][0]['end'] = '2026-12-13'
    _, _, problems, _ = sc_import.build(SQUADS, FIXTURE, draft)
    assert problems == ['SC round 1 is 2026-12-12 to 2026-12-12, but curated/rounds.json has 2026-12-12 to 2026-12-13']
    planted = _sc('Alex', 'Carey', 'ADL')
    planted['previous_total'] = '<img src=x>'
    (tmp_path / 'players-round1.json').write_text(json.dumps([planted]))
    draft['rounds'][0]['end'] = '2026-12-12'
    _, _, problems, _ = sc_import.build(SQUADS, FIXTURE, draft)
    assert len(problems) == 1 and 'not a plain number' in problems[0]


def test_the_saved_sc_fixture_agrees_with_the_draft_rounds():
    fixture = json.loads((DATA / 'fixture.json').read_text(encoding='utf-8'))
    draft = json.loads((CURATED / 'rounds.json').read_text(encoding='utf-8'))
    _, _, problems, _ = sc_import.build(json.loads((DATA / 'squads.json').read_text(encoding='utf-8')), fixture, draft)
    assert problems == []


def test_the_lockout_stays_the_first_one_once_sc_moves_on():
    sc = [_m(2, '2026-12-20T19:15:00+11:00'), _m(1, '2026-12-15T19:15:00+11:00'), _m(1, '2026-12-12T20:50:00+11:00')]
    before = {'competition': {'current_round': 0, 'lockout_start': '2026-12-12T20:10:00+11:00'}}
    assert sc_import.first_lockout(before, sc) == '2026-12-12T20:10:00+11:00'
    during = {'competition': {'current_round': 1, 'lockout_start': '2026-12-20T19:15:00+11:00'}}
    assert sc_import.first_lockout(during, sc) == '2026-12-12T20:50:00+11:00'
    # Compared as times: this sorts first as a string but kicks off ten minutes later.
    assert sc_import.first_lockout(during, sc + [_m(1, '2026-12-12T10:00:00+00:00')]) == '2026-12-12T20:50:00+11:00'
    assert sc_import.first_lockout(during, sc[:1]) is None


def test_no_round_1_kickoff_past_round_1_is_a_problem(tmp_path, monkeypatch):
    monkeypatch.setattr(sc_import, 'RAW', tmp_path)
    settings = json.loads((sc_import.CURATED / 'sc_raw' / 'settings.json').read_text(encoding='utf-8'))
    settings['competition']['current_round'] = 1
    (tmp_path / 'settings.json').write_text(json.dumps(settings))
    (tmp_path / 'players-round1.json').write_text(json.dumps([_sc('Alex', 'Carey', 'ADL')]))
    (tmp_path / 'fixture.json').write_text(json.dumps([_m(2, '2026-12-12T20:10:00+11:00', 'MLR', 'PER') | {'id': 7}]))
    draft = {'rounds': [{'round': 2, 'start': '2026-12-12', 'end': '2026-12-12'}]}
    sc, _, problems, _ = sc_import.build(SQUADS, FIXTURE, draft)
    assert sc['rules']['lockout'] is None
    assert problems == ['SuperCoach is past round 1 but its fixture has no round 1 kickoff to date the first lockout']


def test_rounds_reject_unmatched_and_overlapping():
    _, complete, problems = sc_import.rounds_from([_m(1, '2026-12-12T20:10:00+11:00', 'BNE', 'PER')], FIXTURE)
    assert not complete and 'has 0 CA fixture matches' in problems[0]
    _, _, problems = sc_import.rounds_from([_m(2, '2026-12-12T20:10:00+11:00', 'MLR', 'PER'),
                                            _m(1, '2026-12-15T19:15:00+11:00', 'BNE', 'SY6')], FIXTURE)
    assert problems == ['SC rounds 1 and 2 overlap (2026-12-15 / 2026-12-12)']


def test_our_points_reconcile_with_supercoach_2025_26_totals():
    """SuperCoach's previous_total is the official BBL|15 league total, the only real SC scores we have."""
    squads = json.loads((DATA / 'squads.json').read_text(encoding='utf-8'))
    sc_players = json.loads((CURATED / 'sc_raw' / 'players-round1.json').read_text(encoding='utf-8'))
    matched, problems = sc_import.match_players(sc_players, squads, {})
    assert problems == []
    ours = Counter()
    games = Counter()
    for m in json.loads((DATA / 'matches' / '2025-26.json').read_text(encoding='utf-8')):
        if m['final']:
            continue
        for l in m['lines']:
            if not l.get('sub'):
                ours[l['pid']] += l['sc']
                games[l['pid']] += 1
    played = {pid: p for pid, p in matched.items() if p['previous_games']}
    assert len(played) >= 90
    assert all(games[pid] == p['previous_games'] for pid, p in played.items())
    diffs = [ours[pid] - p['previous_total'] for pid, p in played.items()]
    # What's left is which fielder SuperCoach credits for a shared run-out, plus a stray catch.
    assert sum(d == 0 for d in diffs) >= 0.8 * len(diffs)
    assert max(map(abs, diffs)) <= 20


def test_the_site_price_rate_is_supercoachs_round_1_rate():
    """logic.js PRICE.perPoint turns a price into the average it pays for; SC sets it from last season's average."""
    src = (ROOT / 'logic.js').read_text(encoding='utf-8')
    rate = int(re.search(r'perPoint: (\d+)', src).group(1))
    min_games = int(re.search(r'minGames: (\d+)', src).group(1))
    players = json.loads((CURATED / 'sc_raw' / 'players-round1.json').read_text(encoding='utf-8'))

    def ratios(keep):
        return [min(p['player_stats'], key=lambda s: s['round'])['price'] * p['previous_games'] / p['previous_total']
                for p in players if (p['previous_total'] or 0) > 0 and keep(p['previous_games'] or 0)]
    tested = ratios(lambda g: g >= min_games)
    assert len(tested) >= 60
    assert abs(statistics.median(tested) / rate - 1) < 0.005
    # Most players are priced at the rate to within rounding; SC's own adjustments are the few exceptions.
    assert sum(abs(r / rate - 1) < 0.01 for r in tested) >= 0.75 * len(tested)
    # Below minGames SC blends in a default, so the price isn't the rate and priceGap leaves them out.
    blended = ratios(lambda g: 0 < g < min_games)
    assert len(blended) >= 10 and sum(abs(r / rate - 1) < 0.01 for r in blended) <= 0.25 * len(blended)


def _plain():
    return {'round': 1, 'updated': 'x', 'rules': {'cap': 2000000, 'squad': 17, 'scoring': 11, 'lockout': 'x',
                                                   'positions': {'BAT': {'squad': 7, 'active': 5}}},
            'players': {'a': {'id': 1, 'pos': ['BAT'], 'price': 100, 'own': 1.5, 'chg': -3, 'g': 2, 'pts': 80,
                              'prev': [4, 175]}}}


def test_the_saved_sc_values_are_plain():
    assert sc_import.check_plain(json.loads((DATA / 'sc.json').read_text(encoding='utf-8'))) == []
    assert sc_import.check_plain(_plain()) == []
    sc = _plain()
    sc['rules']['scoring'] = None
    assert sc_import.check_plain(sc) == []


@pytest.mark.parametrize('path, value', [
    (('round',), '1<b>'), (('rules', 'squad'), '17<b>'), (('rules', 'squad'), None),
    (('rules', 'positions', 'BAT', 'active'), '5<b>'), (('players', 'a', 'id'), '1"'),
    (('players', 'a', 'pos'), ['<b>']), (('players', 'a', 'price'), 1.5), (('players', 'a', 'chg'), '-3'),
    (('players', 'a', 'own'), '1.5<b>'), (('players', 'a', 'own'), float('nan')), (('players', 'a', 'prev'), [4, '<b>']), (('players', 'a', 'prev'), [4]),
], ids=lambda v: '.'.join(v) if isinstance(v, tuple) else None)
def test_sc_values_the_site_shows_unescaped_must_be_plain(path, value):
    sc = _plain()
    *parent, key = path
    d = sc
    for k in parent:
        d = d[k]
    d[key] = value
    assert sc_import.check_plain(sc)


def test_sc_position_codes_must_be_plain():
    sc = _plain()
    sc['rules']['positions']['<b>x'] = {'squad': 1, 'active': 1}
    assert sc_import.check_plain(sc)
