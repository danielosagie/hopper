"""Freeze a VM/container sample without reading instructions or evaluators."""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

SEED = 'hopper-osworld-2026-11-28'
DATASET = 'evaluation_examples/test_all.json'
COUNT = 50

def freeze(upstream):
    revision = subprocess.check_output(['git', '-C', upstream, 'rev-parse', 'HEAD'], text=True).strip()
    content = subprocess.check_output(['git', '-C', upstream, 'show', f'{revision}:{DATASET}'])
    domains = json.loads(content)
    population = sum(map(len, domains.values()))
    quotas = {domain: COUNT * len(ids) // population for domain, ids in domains.items()}
    remainders = sorted(domains, key=lambda d: (-(COUNT * len(domains[d]) % population), d))
    for domain in remainders[:COUNT - sum(quotas.values())]:
        quotas[domain] += 1
    tasks = []
    for domain, ids in sorted(domains.items()):
        ranked = sorted(ids, key=lambda i: hashlib.sha256(f'{SEED}/{domain}/{i}'.encode()).digest())
        tasks.extend({'domain': domain, 'id': task} for task in ranked[:quotas[domain]])
    return {'upstream': revision, 'dataset': DATASET, 'datasetSha256': hashlib.sha256(content).hexdigest(),
            'seed': SEED, 'population': population, 'tasks': tasks}

if __name__ == '__main__':
    print(json.dumps(freeze(Path(sys.argv[1])), indent=2))
