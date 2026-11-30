"""Freeze a seeded sample. Portable selection uses only setup and checker compatibility."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path

from ports import plan, task_at

SEED = 'hopper-osworld-2026-11-28'
PORTABLE_SEED = 'hopper-osworld-2026-11-29-b4'
DATASET = 'evaluation_examples/test_all.json'
COUNT = 50


def freeze(upstream, exclude=None):
    revision = subprocess.check_output(['git', '-C', upstream, 'rev-parse', 'HEAD'], text=True).strip()
    content = subprocess.check_output(['git', '-C', upstream, 'show', f'{revision}:{DATASET}'])
    domains = json.loads(content)
    seed, count, minimum = SEED, COUNT, 0
    details = {}
    if exclude is not None:
        previous = json.loads(exclude.read_text())
        if previous['upstream'] != revision:
            raise ValueError('The previous sample must use the same upstream revision')
        old = {entry['id'] for entry in previous['tasks']}
        portable = {}
        for domain, ids in domains.items():
            eligible = []
            for task in ids:
                if task in old:
                    continue
                try:
                    plan(task_at(upstream, {'domain': domain, 'id': task}))
                except (ValueError, SyntaxError, TypeError, KeyError):
                    continue
                eligible.append(task)
            if eligible:
                portable[domain] = eligible
        domains = portable
        seed, count, minimum = PORTABLE_SEED, 30, 2
        details = {'excludedSampleSha256': hashlib.sha256(exclude.read_bytes()).hexdigest(),
                   'offLimitsForTuning': True}
    population = sum(map(len, domains.values()))
    if population < count:
        raise ValueError('The portable inventory has fewer tasks than requested')
    floors = {domain: min(minimum, len(ids)) for domain, ids in domains.items()}
    remainder_count = count - sum(floors.values())
    remainder_pool = population - sum(floors.values())
    weighted = {domain: remainder_count * (len(ids) - floors[domain]) for domain, ids in domains.items()}
    quotas = {domain: floors[domain] + weighted[domain] // remainder_pool for domain in domains}
    remainders = sorted(domains, key=lambda domain: (-(weighted[domain] % remainder_pool), domain))
    for domain in remainders[:count - sum(quotas.values())]:
        quotas[domain] += 1
    tasks = []
    for domain, ids in sorted(domains.items()):
        ranked = sorted(ids, key=lambda i: hashlib.sha256(f'{seed}/{domain}/{i}'.encode()).digest())
        tasks.extend({'domain': domain, 'id': task} for task in ranked[:quotas[domain]])
    if exclude is not None:
        details['strata'] = {domain: {'eligible': len(domains[domain]), 'selected': quotas[domain]}
                             for domain in sorted(domains)}
    return {'upstream': revision, 'dataset': DATASET, 'datasetSha256': hashlib.sha256(content).hexdigest(),
            'seed': seed, 'population': population, **details, 'tasks': tasks}

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('upstream', type=Path)
    parser.add_argument('--exclude', type=Path, help='Select portable tasks outside the specified prior sample.')
    args = parser.parse_args()
    print(json.dumps(freeze(args.upstream, args.exclude), indent=2))
