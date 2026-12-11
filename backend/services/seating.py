"""Rule-based seating recommendations: best fit first, then the guest's
preference. The AI layer can re-rank these when an LLM is configured."""

PREFERENCES = {
    'any': ((), ''),
    'window': (('window',), 'Window seat with a street view'),
    'outdoor': (('outdoor',), 'Open-air table on the balcony'),
    'quiet': (('quiet',), 'Quiet lounge, away from the bar'),
    'bar': (('near bar',), 'Close to the bar'),
    'step-free': (('step-free',), 'Step-free access on the ground floor'),
    'view': (('street view',), 'Street view'),
    'group': (('group',), 'Made for groups'),
    'romantic': (('romantic', 'window'), 'Cosy table for two'),
}


def rank_tables(candidates, party_size, preference='any'):
    """candidates: available tables from the floor plan. Best first, with reasons."""
    wanted, wanted_text = PREFERENCES.get(preference, PREFERENCES['any'])
    ranked = []
    for t in candidates:
        waste = t['capacity'] - party_size
        score = 100 - 8 * waste
        reasons = []
        matched = [f for f in wanted if f in t['features']]
        if matched:
            score += 35
            reasons.append(wanted_text)
        elif wanted:
            score -= 10
        reasons.append(f"Exactly {t['capacity']} seats for your party" if waste == 0
                       else f"{t['capacity']} seats for {party_size}: room to spread out")
        extras = [f for f in t['features'] if f not in wanted and f != 'step-free'][:2]
        if extras:
            reasons.append('Also: ' + ', '.join(extras))
        reasons.append(f"{t['floorName']}, {t['zone']}")
        ranked.append({**t, 'score': score, 'reasons': reasons})
    return sorted(ranked, key=lambda t: (-t['score'], t['id']))
