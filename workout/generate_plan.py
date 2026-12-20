#!/usr/bin/env python3
"""
Generate a 52-week periodized plan and replace DEFAULT_WORKOUT_DATA in the
two tracker HTML files.

Structure:
  4 phases × 12 weeks = 48 weeks, each phase is 3 build + 1 deload × 3.
  Weeks 49-52: Deload → Technique → Peak prep → TEST.

Calendar: Week 0 lead-in Fri 2027-01-01 to Sun 2027-01-03, Week 1 starts Mon 2027-01-04.

Running: 3 runs/week with mileage targets (targetMiles) taken from the 2026
marathon plan in archive/run.html: Wed PM easy (marathon Thu), Fri PM easy
(marathon Fri; replaces Row Z2), Sat AM long run (marathon Sat). Weeks 1-36
follow the marathon build; weeks 37-52 hold a maintenance base. No taper or race.

Features:
  - Rotating primary-lift variants per phase (Squat/Bench/Deadlift/OHP family).
  - Rep schemes shift by phase: Hypertrophy → Strength → Power → Peak.
  - Weekly load cue in notes (RPE/% target) so load progression is explicit.
  - Every strength day ends with 2 rotating core moves.
"""

import json
import re
from datetime import date, timedelta
from pathlib import Path


HERE = Path(__file__).resolve().parent
START_DATE = date(2027, 1, 4)  # Monday of Week 1; Week 0 lead-in is the 3 days before
TOTAL_WEEKS = 52


# --- Reusable schemes -------------------------------------------------------

def main_scheme(phase_idx, build_idx):
    """Return (sets, reps, rpe_note) for the main lift based on phase/week."""
    if phase_idx == 0:        # Hypertrophy
        if build_idx == 3: return ('2', '8–10', 'Deload: half volume, RPE 5.')
        rpe = ['6', '7', '8'][build_idx]
        return ('4', '8–10', f'RPE {rpe}; add 2.5–5 lb vs last week.')
    if phase_idx == 1:        # Strength
        if build_idx == 3: return ('3', '3', 'Deload: 60% of W3 load, crisp reps.')
        pct = ['82%', '85%', '88%'][build_idx]
        return ('5', '5', f'~{pct} 1RM (RPE 7–8). Steady loads across all 5 sets.')
    if phase_idx == 2:        # Power/Hybrid
        if build_idx == 3: return ('3', '3', 'Deload: 60% load, focus on bar speed.')
        pct = ['75%', '78%', '82%'][build_idx]
        return ('5', '3', f'~{pct} 1RM, EXPLOSIVE intent on every rep.')
    if phase_idx == 3:        # Peak
        if build_idx == 3: return ('2', '3', 'Deload: 55% load. Prime the nervous system.')
        pct = ['85%', '90%', '95%'][build_idx]
        reps = ['5', '3', '1'][build_idx]
        sets = ['3', '3', '3'][build_idx]
        return (sets, reps, f'~{pct} 1RM. Rest 3–5 min between sets.')
    raise ValueError(phase_idx)


def accessory_reps(phase_idx):
    return ['10–12', '6–8', '5–6', '4–6'][phase_idx]


def accessory_sets(phase_idx, build_idx):
    if build_idx == 3: return '1'  # deload
    return ['3', '4', '3', '3'][phase_idx]


# --- Lift rotations per phase ----------------------------------------------

# (phase 0 Hypertrophy, phase 1 Strength, phase 2 Power, phase 3 Peak)

SQUAT = [
    'Back Squat',             # P1
    'Front Squat',            # P2
    'Trap Bar Jump Squat',    # P3
    'Safety Bar Squat',       # P4
]

HINGE = [
    'Hex Bar Deadlift',
    'Conventional Deadlift',
    'Deficit Deadlift',
    'Rack Pull',
]

HBENCH = [
    'Multi-Grip Bench',
    'Barbell Bench Press',
    'Speed Bench (60% explosive)',
    'Close-Grip Bench',
]

HROW = [
    'Chest-Supported Row',
    'Pendlay Row',
    'Explosive DB Row',
    'Pendlay Row',
]

OHPRESS = [
    'Landmine Press',
    'Standing Overhead Press',
    'Push Press',
    'Standing Overhead Press',
]

VPULL = [
    'Lat Pulldown',
    'Weighted Pull-up',
    'Weighted Chin-up (explosive)',
    'Weighted Pull-up',
]

PHASE_NAMES = ['Hypertrophy Base', 'Strength', 'Power / Hybrid', 'Peak Strength']


# --- Core rotation (two moves per strength day, varies by phase) -----------

CORE = {
    0: {  # Phase 1: foundational
        'Mon': [('Dead Bug', '3', '10/side', 'Low back pressed into floor.')],
        'Tue': [('Hollow Hold', '3', '30s', 'Lower back flat; small of back pressed down.')],
        'Thu': [('Hanging Knee Raise', '3', '10–12', 'Control the eccentric; no swing.')],
        'Fri': [('Plank', '3', '45s', 'Ribs down, glutes squeezed.')],
        '_common': ('Pallof Press', '3', '10/side', 'Resist rotation; slow exhale.'),
    },
    1: {  # Phase 2: heavier anti-movement
        'Mon': [('Ab Wheel Rollout', '3', '8', 'Stop before lumbar extends.')],
        'Tue': [('Side Plank', '3', '40s/side', 'Stack hips; straight line.')],
        'Thu': [('Suitcase Carry', '3', '30 steps/side', 'Heavy DB; don\'t lean.')],
        'Fri': [('Hanging Leg Raise', '3', '8–10', 'Full control; no kipping.')],
        '_common': ('Farmer Carry', '3', '30 steps', 'Grip + trunk integration.'),
    },
    2: {  # Phase 3: dynamic/rotational
        'Mon': [('Medicine Ball Slam', '3', '6', 'Full-body power expression.')],
        'Tue': [('Cable Chop (high-to-low)', '3', '8/side', 'Rotate through hips; brace trunk.')],
        'Thu': [('Half-Kneeling Pallof Press', '3', '10/side', 'Kneeling adds instability.')],
        'Fri': [('Plank w/ Shoulder Tap', '3', '10/side', 'Minimize hip sway.')],
        '_common': ('Pallof Walkout', '3', '8/side', 'Resist rotation while stepping out.'),
    },
    3: {  # Phase 4: stability under heavy load
        'Mon': [('Dead Bug (pause)', '3', '8/side', 'Hold extended position 2s.')],
        'Tue': [('Ab Wheel Rollout', '3', '8–10', 'Deeper range as able.')],
        'Thu': [('Farmer Carry (heavy)', '3', '40 steps', 'Build full-body stiffness.')],
        'Fri': [('Hollow Rock', '3', '20s', 'Lower back glued down throughout.')],
        '_common': ('Side Plank w/ Reach', '3', '8/side', 'Reach under and up.'),
    },
}


# --- Build a strength session ---------------------------------------------

def session(phase_idx, build_idx, day_label, main_name, acc_list, core_day_key):
    main_sets, main_reps, main_note = main_scheme(phase_idx, build_idx)
    acc_s = accessory_sets(phase_idx, build_idx)
    acc_r = accessory_reps(phase_idx)
    exercises = [{
        'name': main_name,
        'sets': main_sets,
        'reps': main_reps,
        'notes': main_note,
    }]
    for acc_name, acc_hint in acc_list:
        exercises.append({
            'name': acc_name,
            'sets': acc_s,
            'reps': acc_r if '/side' not in (acc_hint or '') else acc_r + '/side',
            'notes': acc_hint,
        })
    # Add core: one day-specific + one common move
    for core_name, c_sets, c_reps, c_notes in CORE[phase_idx][day_label]:
        exercises.append({'name': core_name, 'sets': c_sets, 'reps': c_reps, 'notes': c_notes})
    common = CORE[phase_idx]['_common']
    exercises.append({'name': common[0], 'sets': common[1], 'reps': common[2], 'notes': common[3]})
    return exercises


# --- Day builders ---------------------------------------------------------

def build_day(phase_idx, build_idx, week_label, dow):
    """Return (am, pm) workout dicts for this week+day, or (None, None)."""
    phase_name = PHASE_NAMES[phase_idx]
    warm = 'Warm-up: 8–10 min easy bike or row, then 2–3 progressive warm-up sets for the first lift.'
    cardio_warm = 'Warm-up: 5–8 min easy, keep RPE under 4/10.'

    if dow == 'Mon':  # Lower A — Squat
        ex = session(phase_idx, build_idx, 'Mon',
                     SQUAT[phase_idx],
                     [('Bulgarian Split Squat', 'Controlled; load as able.'),
                      ('Standing Calf Raise', 'Pause 1s at top.')],
                     'Mon')
        am = {'session': f'Lower A — Squat ({phase_name})', 'type': 'Strength',
              'exercises': ex, 'notes': warm}
        pm = {'session': 'Bike — Zone 2', 'type': 'Run/Cardio',
              'notes': f'{25 if build_idx==3 else 35} min easy aerobic (RPE 3–4/10).'}
        return am, pm

    if dow == 'Tue':  # Upper A — Horizontal Push/Pull
        ex = session(phase_idx, build_idx, 'Tue',
                     HBENCH[phase_idx],
                     [(HROW[phase_idx], 'Pause 1s at the squeeze.'),
                      ('Rope Face Pull', 'Elbows high; thumbs back.')],
                     'Tue')
        am = {'session': f'Upper A — Horizontal ({phase_name})', 'type': 'Strength',
              'exercises': ex, 'notes': warm}
        pm = {'session': 'Row — Zone 2', 'type': 'Run/Cardio',
              'notes': f'{25 if build_idx==3 else 35} min easy aerobic.'}
        return am, pm

    if dow == 'Wed':  # Mobility + dedicated core
        ex = [
            {'name': 'Ankle Dorsiflexion Rocks', 'sets': '2', 'reps': '10/side', 'notes': 'Heel down; controlled.'},
            {'name': '90/90 Hip Switches', 'sets': '2', 'reps': '8/side', 'notes': 'Smooth transitions, upright trunk.'},
            {'name': 'Open Books (T-spine)', 'sets': '2', 'reps': '8/side', 'notes': 'Breathe into rotation.'},
            {'name': 'Dead Bug', 'sets': '3', 'reps': '10/side', 'notes': 'Opposite arm + leg; low back pinned.'},
            {'name': 'Bird Dog', 'sets': '3', 'reps': '8/side', 'notes': 'Hold 2s at end range.'},
            {'name': 'Side Plank', 'sets': '3', 'reps': '30–45s/side', 'notes': 'Straight line, hips stacked.'},
            {'name': 'Hollow Hold', 'sets': '3', 'reps': '30s', 'notes': 'Small of back pressed down.'},
        ]
        am = {'session': 'Mobility + Core', 'type': 'Strength',
              'exercises': ex, 'notes': cardio_warm}
        pm = {'session': 'Easy Run or Bike', 'type': 'Run/Cardio',
              'notes': '30–35 min aerobic Z2; optional.'}
        return am, pm

    if dow == 'Thu':  # Lower B — Hinge
        ex = session(phase_idx, build_idx, 'Thu',
                     HINGE[phase_idx],
                     [('Single-leg RDL', 'Hinge from hip; neutral spine.'),
                      ('Glider Hamstring Curl', 'Sliders/glider; eccentric focus.')],
                     'Thu')
        am = {'session': f'Lower B — Hinge ({phase_name})', 'type': 'Strength',
              'exercises': ex, 'notes': warm}
        pm = {'session': 'Bike — Zone 2', 'type': 'Run/Cardio',
              'notes': f'{25 if build_idx==3 else 30} min easy aerobic.'}
        return am, pm

    if dow == 'Fri':  # Upper B — Vertical Push/Pull
        ex = session(phase_idx, build_idx, 'Fri',
                     OHPRESS[phase_idx],
                     [(VPULL[phase_idx], 'Full stretch, controlled.'),
                      ('DB Lateral Raise', 'Light; strict form.')],
                     'Fri')
        am = {'session': f'Upper B — Vertical ({phase_name})', 'type': 'Strength',
              'exercises': ex, 'notes': warm}
        pm = {'session': 'Row — Zone 2', 'type': 'Run/Cardio',
              'notes': f'{25 if build_idx==3 else 35} min easy aerobic.'}
        return am, pm

    if dow == 'Sat':  # Long run — progresses across the year
        week_num = 1  # filled in below with global week, overwritten
        base = 55
        return 'SAT', None

    if dow == 'Sun':  # Recovery/mobility
        ex = [
            {'name': 'Walk + Mobility', 'sets': '1', 'reps': '20–30 min', 'notes': 'Easy walk + any lingering mobility.'},
            {'name': 'Couch Stretch', 'sets': '1', 'reps': '45s/side', 'notes': 'Hip flexor length.'},
            {'name': 'Band Pull-aparts', 'sets': '2', 'reps': '15', 'notes': 'Light; shoulder prep.'},
        ]
        am = {'session': 'Recovery + Mobility', 'type': 'Strength',
              'exercises': ex, 'notes': 'Keep this restorative.'}
        pm = {'session': 'Recovery Walk', 'type': 'Run/Cardio',
              'notes': '20–30 min walk; rest if tired.'}
        return am, pm

    return None, None


def long_run_minutes(global_week_num, phase_idx, build_idx):
    """Base trail run length + progressive bump across the year.
       Deload weeks cut to ~60% of build-week length.
    """
    base_by_phase = [55, 65, 75, 60]  # minutes for W1 of each phase
    bump_per_build = [5, 5, 5, 0]     # W1→W2→W3 increment
    base = base_by_phase[phase_idx]
    if build_idx == 3:
        return int(base * 0.6)
    return base + bump_per_build[phase_idx] * build_idx


# --- Taper/test weeks 49-52 -----------------------------------------------

def finale_day(week_idx_in_finale, dow):
    """Weeks 49-52: deload, technique, peak-prep, TEST."""
    names = ['Deload', 'Technique & Tempo', 'Peak Prep', 'TEST WEEK']
    label = names[week_idx_in_finale]
    is_test = (week_idx_in_finale == 3)
    is_tech = (week_idx_in_finale == 1)

    def strength_session(primary_name, acc_list, main_sets, main_reps, note):
        ex = [{'name': primary_name, 'sets': main_sets, 'reps': main_reps, 'notes': note}]
        for name, hint in acc_list:
            ex.append({'name': name, 'sets': '2', 'reps': '6–8', 'notes': hint})
        # light core
        ex.append({'name': 'Dead Bug', 'sets': '2', 'reps': '8/side', 'notes': 'Control.'})
        ex.append({'name': 'Pallof Press', 'sets': '2', 'reps': '10/side', 'notes': 'Resist rotation.'})
        return ex

    warm = 'Thorough warm-up; progressive top-down loading.'

    if dow == 'Mon':
        if is_test:
            notes = 'Work up to a 1RM: 5@50%, 3@70%, 2@80%, 1@87%, 1@92%, 1@97%, 1RM attempt. 3 min rest between work sets.'
            ex = strength_session('Back Squat — 1RM Test',
                                  [('Pallof Press', 'Prime trunk.')],
                                  '1', '1', notes)
        elif is_tech:
            ex = strength_session('Tempo Back Squat', [('Goblet Squat', 'Light; form check.')],
                                  '4', '5', '3-second descent, 1-second pause. Empty-to-moderate bar.')
        else:
            pct = ['50–60%', None, '80%'][week_idx_in_finale if week_idx_in_finale < 3 else 2]
            ex = strength_session('Back Squat',
                                  [('Walking Lunge', 'Moderate load.')],
                                  '3', '5', f'{pct} 1RM. Crisp reps; no strain.')
        am = {'session': f'Lower A — {label}', 'type': 'Strength', 'exercises': ex, 'notes': warm}
        pm = {'session': 'Bike — Zone 2', 'type': 'Run/Cardio', 'notes': '25 min easy.'}
        return am, pm

    if dow == 'Tue':
        if is_test:
            notes = 'Work up to a 1RM on the bench: 5@50%, 3@70%, 2@80%, 1@87%, 1@92%, 1@97%, 1RM.'
            ex = strength_session('Bench Press — 1RM Test',
                                  [('Chin-up', 'Prime pull.')],
                                  '1', '1', notes)
        elif is_tech:
            ex = strength_session('Tempo Bench Press', [('DB Row', 'Form focus.')],
                                  '4', '5', '3-sec descent, 2-sec pause on chest.')
        else:
            pct = '50–60%' if week_idx_in_finale == 0 else '80%'
            ex = strength_session('Bench Press',
                                  [('DB Row', 'Pause at the squeeze.')],
                                  '3', '5', f'{pct} 1RM.')
        am = {'session': f'Upper A — {label}', 'type': 'Strength', 'exercises': ex, 'notes': warm}
        pm = {'session': 'Row — Zone 2', 'type': 'Run/Cardio', 'notes': '20 min easy.'}
        return am, pm

    if dow == 'Wed':
        ex = [
            {'name': 'Ankle Rocks', 'sets': '2', 'reps': '10/side', 'notes': 'Easy mobility.'},
            {'name': 'Hip Openers', 'sets': '2', 'reps': '8/side', 'notes': 'Breathe.'},
            {'name': 'Dead Bug', 'sets': '2', 'reps': '8/side', 'notes': 'Low-load.'},
            {'name': 'Side Plank', 'sets': '2', 'reps': '30s/side', 'notes': 'Easy.'},
        ]
        am = {'session': 'Mobility + Core (light)', 'type': 'Strength', 'exercises': ex,
              'notes': 'Recovery day. Keep RPE under 5.'}
        pm = {'session': 'Easy Walk', 'type': 'Run/Cardio', 'notes': '20–30 min, optional.'}
        return am, pm

    if dow == 'Thu':
        if is_test:
            notes = 'Work up to a 1RM: 5@50%, 3@70%, 2@80%, 1@87%, 1@92%, 1@97%, 1RM attempt.'
            ex = strength_session('Deadlift — 1RM Test',
                                  [('Rack Pull', 'Prime lockout.')],
                                  '1', '1', notes)
        elif is_tech:
            ex = strength_session('Deadlift (paused off floor)',
                                  [('RDL', 'Form.')],
                                  '4', '3', '2-sec pause 1 inch off floor; light bar.')
        else:
            pct = '50–60%' if week_idx_in_finale == 0 else '80%'
            ex = strength_session('Deadlift',
                                  [('RDL', 'Hinge drill.')],
                                  '3', '5', f'{pct} 1RM. No grinding.')
        am = {'session': f'Lower B — {label}', 'type': 'Strength', 'exercises': ex, 'notes': warm}
        pm = {'session': 'Bike — Zone 2', 'type': 'Run/Cardio', 'notes': '20 min easy.'}
        return am, pm

    if dow == 'Fri':
        if is_test:
            notes = 'Work up to a 1RM on overhead press: 5@50%, 3@70%, 2@80%, 1@87%, 1@92%, 1@97%, 1RM.'
            ex = strength_session('Overhead Press — 1RM Test',
                                  [('Pull-up', 'Prime pull.')],
                                  '1', '1', notes)
        elif is_tech:
            ex = strength_session('Tempo Overhead Press',
                                  [('Pull-up', 'Form focus.')],
                                  '4', '5', '3-sec descent, pause at shoulders.')
        else:
            pct = '50–60%' if week_idx_in_finale == 0 else '80%'
            ex = strength_session('Overhead Press',
                                  [('Pull-up', 'Full stretch, controlled.')],
                                  '3', '5', f'{pct} 1RM.')
        am = {'session': f'Upper B — {label}', 'type': 'Strength', 'exercises': ex, 'notes': warm}
        pm = {'session': 'Row — Zone 2', 'type': 'Run/Cardio', 'notes': '20 min easy.'}
        return am, pm

    if dow == 'Sat':
        length = [45, 40, 50, 30][week_idx_in_finale]
        am = {'session': 'Trail Run — Easy Endurance', 'type': 'Run/Cardio',
              'notes': f'{length} min easy on trails. Recovery pace — hike climbs if needed.'}
        pm = {'session': 'Easy Recovery Spin', 'type': 'Run/Cardio',
              'notes': '15–20 min very easy.'}
        return am, pm

    if dow == 'Sun':
        ex = [
            {'name': 'Walk + Mobility', 'sets': '1', 'reps': '20–30 min', 'notes': 'Easy.'},
            {'name': 'Couch Stretch', 'sets': '1', 'reps': '45s/side', 'notes': 'Hip flexor.'},
        ]
        am = {'session': 'Recovery + Mobility', 'type': 'Strength', 'exercises': ex,
              'notes': 'Restorative.'}
        pm = {'session': 'Recovery Walk', 'type': 'Run/Cardio', 'notes': '20–30 min, optional.'}
        return am, pm

    return None, None


# --- Main generator -------------------------------------------------------

DOWS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']


def generate_plan():
    plan = {}
    for wk in range(1, TOTAL_WEEKS + 1):
        in_finale = wk >= 49
        if not in_finale:
            phase_idx = (wk - 1) // 12          # 0..3
            build_idx = (wk - 1) % 4            # 0=W1, 1=W2, 2=W3, 3=Deload
        for i, dow in enumerate(DOWS):
            d = START_DATE + timedelta(days=(wk - 1) * 7 + i)
            if in_finale:
                am, pm = finale_day(wk - 49, dow)
            else:
                if dow == 'Sat':
                    length = long_run_minutes(wk, phase_idx, build_idx)
                    am = {'session': 'Trail Run — Easy Endurance', 'type': 'Run/Cardio',
                          'notes': f'{length} min on trails at conversational effort. Hike steep climbs.'}
                    pm = {'session': 'Easy Recovery Spin', 'type': 'Run/Cardio',
                          'notes': '20–30 min very easy bike spin or relaxed walk.'}
                else:
                    am, pm = build_day(phase_idx, build_idx, wk, dow)
            entry = {'date': d.isoformat(), 'week': wk, 'day': dow,
                     'am': am, 'pm': pm}
            plan[d.isoformat()] = entry
    return plan


def inject_into_html(path, plan):
    with open(path) as f:
        html = f.read()
    m = re.search(r'const DEFAULT_WORKOUT_DATA = (\{.*?\});\n', html, re.DOTALL)
    if not m:
        raise RuntimeError(f'DEFAULT_WORKOUT_DATA not found in {path}')
    new_json = json.dumps(plan, separators=(',', ':'), ensure_ascii=False)
    new_line = f'const DEFAULT_WORKOUT_DATA = {new_json};\n'
    new_html = html[:m.start()] + new_line + html[m.end():]
    with open(path, 'w') as f:
        f.write(new_html)


# --- Week 0 lead-in + run targets ----------------------------------------

def add_week0(plan):
    """Fri-Sun before Week 1 reuse Week 1's Fri/Sat/Sun sessions so the plan starts Jan 1."""
    for offset in (3, 2, 1):
        src = START_DATE + timedelta(days=7 - offset)   # Week 1 Fri/Sat/Sun
        dst = START_DATE - timedelta(days=offset)
        day = json.loads(json.dumps(plan[src.isoformat()]))
        day.update(date=dst.isoformat(), week=0)
        assert dst.strftime('%a') == day['day'], (dst, day['day'])
        plan[dst.isoformat()] = day
    return dict(sorted(plan.items()))


BUILD_THROUGH = 36                                     # last marathon week used
MAINTAIN = {'wed': 6.0, 'fri': 5.0, 'sat': 14.0}       # 25 mi/week
MAINTAIN_DELOAD = {'wed': 4.5, 'fri': 3.5, 'sat': 10.0}  # 18 mi/week
WEEK0 = {'fri': 1.5, 'sat': 3.0}
RUN_DELOAD_WEEKS = set(range(4, 49, 4)) | {49, 52}     # strength deloads + finale deload/test weeks

EASY = ('{m} mi easy, conversational (RPE 3-4/10, HR under cap). '
        'Walk breaks are fine; hit the distance, not a pace.')
LONG = ('{m} mi long run, easy effort. Trails or road; hike steep climbs and keep downhills relaxed. '
        'If you feel good, make the last 10 min slightly quicker.')
DELOAD_NOTE = ' Deload week: shorter and easy.'


def marathon_targets(path):
    """{week: {'wed','fri','sat'}} miles from the 2026 marathon tracker (Thu/Fri/Sat runs)."""
    text = Path(path).read_text(encoding='utf-8')
    m = re.search(r'const DEFAULT_WORKOUT_DATA\s*=\s*(\{.*?\});?\n', text, re.DOTALL)
    mar = json.loads(m.group(1))
    out = {}
    for d in mar.values():
        slot = {'Thu': 'wed', 'Fri': 'fri', 'Sat': 'sat'}.get(d['day'])
        for s in ('am', 'pm'):
            p = d[s]
            if not slot or not p or p.get('type') != 'Run/Cardio' or 'Run' not in p['session']:
                continue
            mi = re.search(r'([\d.]+) mi', p.get('notes') or '')
            if mi:
                out.setdefault(d['week'], {})[slot] = float(mi.group(1))
    return out


def apply_run_targets(plan, marathon_path):
    mt = marathon_targets(marathon_path)
    fmt = lambda x: f'{x:g}'
    for d in plan.values():
        w = d['week']
        deload = w in RUN_DELOAD_WEEKS
        if w == 0:
            t = WEEK0
        elif w <= BUILD_THROUGH:
            t = mt[w]
            assert set(t) == {'wed', 'fri', 'sat'}, (w, t)
        else:
            t = MAINTAIN_DELOAD if deload else MAINTAIN
        slot = kind = tm = None
        if d['day'] == 'Wed' and d['pm'] and d['pm']['session'] == 'Easy Run or Bike':
            slot, kind, tm = 'pm', 'easy', t.get('wed')
        elif d['day'] == 'Fri' and d['pm'] and d['pm']['session'].startswith('Row'):
            slot, kind, tm = 'pm', 'easy', t.get('fri')
        elif d['day'] == 'Sat' and d['am'] and d['am']['session'].startswith('Trail Run'):
            slot, kind, tm = 'am', 'long', t.get('sat')
        if not slot or tm is None:
            continue
        m = fmt(tm)
        d[slot] = {
            'session': f'Easy Run: {m} mi' if kind == 'easy' else f'Long Run: {m} mi',
            'type': 'Run/Cardio', 'exercises': None, 'targetMiles': tm,
            'notes': (EASY if kind == 'easy' else LONG).format(m=m) + (DELOAD_NOTE if deload else ''),
        }
    return plan


# --- Row + trainer targets ---------------------------------------------------
# Tue PM row is the one quality aerobic session of the week; Mon/Thu bikes follow
# heavy leg days, so they stay strictly Zone 2 (no intervals) to protect leg strength.
# Volume steps DOWN in Phase 3 because running peaks there (22-37.5 mi/week).
# Row paces are offsets from your 10k erg pace per 500 m (P10k). Set ROW_10K_SPLIT
# (e.g. '2:05') to print absolute splits instead of offsets.
ROW_10K_SPLIT = '2:00.75'  # 40:15 10k erg (2026-12-20)

def _ref():
    """10k pace in seconds per 500 m, or None when no 10k time is set."""
    if not ROW_10K_SPLIT:
        return None
    m, sec = ROW_10K_SPLIT.split(':')
    return int(m) * 60 + float(sec)

def _split(offset):
    if not ROW_10K_SPLIT:
        return f'P10k {offset:+d}s/500m' if offset else 'P10k'
    m, sec = ROW_10K_SPLIT.split(':')
    t = int(m) * 60 + float(sec) + offset
    return f'{int(t // 60)}:{t % 60:04.1f}/500m'

# (total meters, session name, pace offset vs P10k in s/500m for the main work, notes) per phase, per build week W1..W3
ROW_PHASES = [
    # Phase 1 Hypertrophy Base: aerobic volume, technique at low rate
    [(m, f'Row: {m:,} m steady', 13, f'{m:,} m continuous at {_split(12)} to {_split(15)}, rate 18-20. Nasal-breathing effort; legs-body-arms sequence.')
     for m in (6000, 7000, 8000)],
    # Phase 2 Strength: threshold intervals, moderate total work
    [(n * 1500 + 2000, f'Row: {n}×1,500 m threshold', -1, f'1,000 m easy, then {n}×1,500 m at {_split(-2)} to {_split(0)} (rate 22-24), 3:00 easy paddle between. 1,000 m cool-down.')
     for n in (3, 4, 5)],
    # Phase 3 Power / Hybrid: short, sharp, low fatigue (running is at its peak)
    [(n * 250 + 3000, f'Row: {n}×250 m power', -12, f'1,500 m easy with 3 builds, then {n}×250 m at {_split(-12)} or faster (rate 28-32), 1:30 easy between. 1,500 m cool-down.')
     for n in (6, 8, 10)],
    # Phase 4 Peak Strength: steady aerobic, finish with a 10k-pace piece
    [(m, f'Row: {m:,} m steady + finish', 12, f'{m - 1000:,} m at {_split(12)}, last 1,000 m at {_split(0)}. Rate 18-20, then 22-24 for the finish.')
     for m in (7000, 7000, 8000)],
]
ROW_FINALE = [4000, 4000, 3000, 3000]   # weeks 49-52, all easy

# Trainer: miles per phase, W1..W3, for (Mon, Thu). Mon carries the longer ride; Thu stays
# shorter (Fri is a run). Phase 1 peaks at 20 mi while running is lowest; Phase 3 drops
# while running peaks. Zone 2 = 60-70% FTP or HR zone 2.
BIKE_Z2_MPH = 17          # trainer speed at Zone 2, used for the time estimate and cap
BIKE_PHASES = [
    ((15, 17.5, 20), (12, 13, 14)),   # 1 Hypertrophy Base (run 7.5-13.75 mi/wk)
    ((13, 14, 15), (11, 12, 12)),     # 2 Strength
    ((9, 10, 10), (8, 8, 9)),         # 3 Power / Hybrid (run peaks at 37.5)
    ((13, 14, 15), (11, 12, 12)),     # 4 Peak Strength
]
BIKE_DELOAD = 7
BIKE_FINALE = [7, 9, 9, 7]
BIKE_NOTE = ('{mi:g} mi Zone 2 on the trainer (about {est} min at {mph} mph): 60-70% FTP or HR zone 2, '
             'cadence 85-95. Cap at {cap} min if the trainer reads slow. No intervals: this follows a heavy leg session.')
SPIN_NOTE = '20-30 min recovery spin under 55% FTP, cadence 90+. Walk instead if legs are heavy.'

def apply_cardio_targets(plan):
    for d in plan.values():
        w = d['week']
        for slot in ('am', 'pm'):
            p = d[slot]
            if not p or p.get('type') != 'Run/Cardio':
                continue
            name = p['session']
            if w == 0 or not (name.startswith('Row') or name.startswith('Bike') or name == 'Easy Recovery Spin'):
                continue
            if name.startswith('Row'):
                if w >= 49:
                    m = ROW_FINALE[w - 49]
                    d[slot] = {'session': f'Row: {m:,} m easy', 'type': 'Run/Cardio', 'exercises': None,
                               'targetMeters': m, 'paceOffset': 15, 'refSplit': _ref(), 'notes': f'{m:,} m at {_split(15)}, rate 18. Keep it light for test week.'}
                    continue
                phase_idx, build_idx = (w - 1) // 12, (w - 1) % 4
                if build_idx == 3:  # deload; shorter in Phase 3 so it stays below that phase's build weeks
                    m, off = (4000 if phase_idx == 2 else 5000), 18
                    sess, note = f'Row: {m:,} m easy', f'{m:,} m at {_split(18)}, rate 18. Deload: easy, technical.'
                else:
                    m, sess, off, note = ROW_PHASES[phase_idx][build_idx]
                # paceOffset + refSplit let the app turn any logged row into an estimated 10k pace.
                d[slot] = {'session': sess, 'type': 'Run/Cardio', 'exercises': None, 'targetMeters': m,
                           'paceOffset': off, 'refSplit': _ref(), 'notes': note}
            elif name == 'Easy Recovery Spin':
                p['notes'] = SPIN_NOTE
            else:  # Bike
                if w >= 49:
                    mi = BIKE_FINALE[w - 49]
                else:
                    phase_idx, build_idx = (w - 1) // 12, (w - 1) % 4
                    mon, thu = BIKE_PHASES[phase_idx]
                    mi = BIKE_DELOAD if build_idx == 3 else (mon if d['day'] == 'Mon' else thu)[build_idx]
                est = round(mi / BIKE_Z2_MPH * 60)
                d[slot] = {'session': f'Bike: {mi:g} mi Zone 2', 'type': 'Run/Cardio', 'exercises': None,
                           'targetBikeMiles': mi,
                           'notes': BIKE_NOTE.format(mi=mi, est=est, mph=BIKE_Z2_MPH, cap=round(est * 1.15 / 5) * 5)}
    return plan


def write_local_build(sites_path, local_path):
    """strength-cardio.html = Sites build with sync disabled (single source of truth)."""
    html = Path(sites_path).read_text(encoding='utf-8')
    html, n = re.subn(r"^const BACKEND_URL = '[^']*';.*$",
                      "const BACKEND_URL = ''; // local-only build: generated from strength-cardio-sites.html with sync disabled",
                      html, count=1, flags=re.MULTILINE)
    assert n == 1
    Path(local_path).write_text(html, encoding='utf-8')


def build_outputs():
    """Regenerate every derived HTML file from strength-cardio-sites.html."""
    sites = HERE / 'strength-cardio-sites.html'
    write_local_build(sites, HERE / 'strength-cardio.html')
    print('Regenerated strength-cardio.html')


if __name__ == '__main__':
    plan = apply_cardio_targets(apply_run_targets(add_week0(generate_plan()), HERE / 'archive' / 'run.html'))
    print(f'Generated {len(plan)} days, weeks '
          f'{min(v["week"] for v in plan.values())}-{max(v["week"] for v in plan.values())}')
    print(f'First: {min(plan)}  Last: {max(plan)}')
    weekly = {}
    for v in plan.values():
        for s in ('am', 'pm'):
            if v[s] and v[s].get('targetMiles'):
                weekly[v['week']] = weekly.get(v['week'], 0) + v[s]['targetMiles']
    print('Run miles/week:', ' '.join(f'w{w}:{weekly[w]:g}' for w in sorted(weekly)))
    sites = HERE / 'strength-cardio-sites.html'
    inject_into_html(sites, plan)
    print(f'Updated {sites}')
    build_outputs()
