"""Port local OSWorld setup and result transport. Import upstream metrics unchanged."""
import ast
import hashlib
import importlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import types
import urllib.parse
import urllib.request
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent
HOME = PurePosixPath('/home/user')
LIMIT = 128 * 1024 * 1024
METRICS = {
    'compare_table': 'table',
    'compare_csv': 'table',
    'compare_zip_files': 'vscode',
    'compare_result_files': 'vscode',
    'check_json_settings': 'vscode',
    'check_json_keybindings': 'vscode',
    'compare_text_file': 'vscode',
    'compare_pptx_files': 'slides',
    'evaluate_presentation_fill_to_rgb_distance': 'slides',
    'check_tabstops': 'docs',
    'check_italic_font_size_14': 'docs',
    'compare_unique_train_records': 'docs',
    'compare_docx_files': 'docs',
    'compare_docx_files_and_ignore_new_lines': 'docs',
    'compare_font_names': 'docs',
    'has_page_numbers_in_footers': 'docs',
    'is_first_line_centered': 'docs',
    'compare_docx_tables': 'docs',
    'compare_docx_images': 'docs',
    'check_highlighted_words': 'docs',
    'evaluate_strike_through_last_paragraph': 'docs',
    'evaluate_colored_words_in_tables': 'docs',
    'compare_line_spacing': 'docs',
    'contains_page_break': 'docs',
    'check_file_exists_and_structure_sim': 'gimp',
    'check_image_mirror': 'gimp',
    'check_saturation_increase_and_structure_sim': 'gimp',
    'check_brightness_decrease_and_structure_sim': 'gimp',
    'check_contrast_increase_and_structure_sim': 'gimp',
    'check_structure_sim': 'gimp',
    'check_triangle_position': 'gimp',
    'check_palette_and_structure_sim': 'gimp',
    'check_textbox_on_leftside': 'gimp',
    'check_green_background': 'gimp',
}
APPS = {'.xlsx': 'libreoffice', '.ods': 'libreoffice', '.pptx': 'libreoffice', '.odp': 'libreoffice',
        '.docx': 'libreoffice', '.odt': 'libreoffice', '.txt': 'code', '.json': 'code', '.xcf': 'gimp',
        '.code-workspace': 'code', '.py': 'code',
        '.jpg': 'gimp', '.jpeg': 'gimp', '.png': 'gimp', '.pdf': 'libreoffice'}


def guest(value):
    path = PurePosixPath(value)
    if not path.is_relative_to(HOME) or '..' in path.parts:
        raise ValueError('Path is outside the OSWorld task home')
    return str(PurePosixPath('/home/hopper') / path.relative_to(HOME))


def host_allowed(url, first=False):
    parsed = urllib.parse.urlsplit(url)
    host = parsed.hostname or ''
    if parsed.scheme != 'https' or parsed.username or parsed.password or parsed.port not in (None, 443):
        return False
    if first:
        return host == 'huggingface.co' and parsed.path.startswith('/datasets/xlangai/ubuntu_osworld_file_cache/resolve/')
    return host == 'huggingface.co' or host.endswith(('.huggingface.co', '.hf.co', '.xethub.hf.co'))


class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not host_allowed(newurl):
            raise ValueError('OSWorld asset redirected outside the approved hosts')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def file_for(url, cache):
    if not host_allowed(url, first=True):
        raise ValueError('Expected a public OSWorld asset URL')
    to = cache / hashlib.sha256(url.encode()).hexdigest()
    if to.is_file():
        return to
    cache.mkdir(parents=True, exist_ok=True)
    opener = urllib.request.build_opener(Redirect())
    temp_path = None
    try:
        with opener.open(url, timeout=25) as response, tempfile.NamedTemporaryFile(dir=cache, delete=False) as output:
            temp_path = Path(output.name)
            count = 0
            while chunk := response.read(128 * 1024):
                count += len(chunk)
                if count > LIMIT:
                    raise ValueError('OSWorld asset exceeds the file limit')
                output.write(chunk)
        if not count:
            raise ValueError('OSWorld asset is empty')
        temp_path.replace(to)
        return to
    finally:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)


def post_step(config):
    kind, params = config['type'], config['parameters']
    if kind == 'activate_window' and isinstance(params.get('window_name'), str):
        return {'type': 'activate', 'title': params['window_name'], 'strict': params.get('strict', False)}
    if kind == 'sleep' and type(params.get('seconds')) in (int, float) and 0 <= params['seconds'] <= 12:
        return {'type': 'sleep', 'seconds': params['seconds']}
    command = params.get('command', [])
    if kind != 'execute' or len(command) != 3 or command[:2] not in (['python', '-c'], ['python3', '-c']):
        raise ValueError('No compatible evaluator postconfig port')
    operations = []
    for node in ast.parse(command[2].strip()).body:
        if isinstance(node, ast.Import) and all(alias.name in ('time', 'pyautogui') and not alias.asname for alias in node.names):
            continue
        call = node.value if isinstance(node, ast.Expr) else None
        if (not isinstance(call, ast.Call) or call.keywords or not isinstance(call.func, ast.Attribute)
                or not isinstance(call.func.value, ast.Name)):
            raise ValueError('Unsupported evaluator postconfig statement')
        key = (call.func.value.id, call.func.attr)
        args = [ast.literal_eval(arg) for arg in call.args]
        if key == ('time', 'sleep') and len(args) == 1 and type(args[0]) in (int, float) and 0 <= args[0] <= 12:
            operations.append({'type': 'sleep', 'seconds': args[0]})
        elif key == ('pyautogui', 'hotkey') and args in (['ctrl', 's'], [['shift', 'ctrl', 'e']]):
            chord = 'ctrl+s' if args == ['ctrl', 's'] else 'shift+ctrl+e'
            operations.append({'type': 'key', 'key': chord})
        elif key == ('pyautogui', 'press') and args == [['enter']]:
            operations.append({'type': 'key', 'key': 'Return'})
        elif (key == ('pyautogui', 'write') and len(args) == 1 and isinstance(args[0], str)
              and re.fullmatch(r'[A-Za-z0-9_. -]{1,100}', args[0])):
            operations.append({'type': 'type', 'text': args[0]})
        else:
            raise ValueError('Unsupported evaluator postconfig operation')
    return {'type': 'sequence', 'actions': operations}


def post_plan(config, result):
    steps = [post_step(row) for row in config]
    actions = [action for row in steps for action in (row['actions'] if row['type'] == 'sequence' else [row])]
    if (actions and actions[0]['type'] == 'activate'
            and all(row['type'] == 'sleep' or row == {'type': 'key', 'key': 'ctrl+s'} for row in actions[1:])
            and sum(row['type'] == 'key' for row in actions[1:]) == 1
            and Path(result).name.casefold() in actions[0]['title'].casefold()):
        return [{**actions[0], 'type': 'save-result', 'path': result, 'actions': actions[1:]}]
    return steps


def plan(task):
    opening = []
    for config in task['config']:
        kind, params = config['type'], config['parameters']
        if kind == 'download':
            for entry in params['files']:
                if not host_allowed(entry['url'], first=True):
                    raise ValueError('Setup uses an asset outside the public OSWorld cache')
                opening.append({'type': 'download', 'url': entry['url'], 'path': guest(entry['path'])})
        elif kind == 'open':
            path = guest(params['path'])
            app = APPS.get(Path(path).suffix.lower())
            if app is None:
                raise ValueError('No file association for this setup')
            opening.append({'type': 'launch', 'app': app, 'args': [path]})
        elif kind == 'launch' and isinstance(params['command'], list) and params['command'][0] in (
                'gimp', 'vlc', 'libreoffice', 'code', 'nautilus'):
            app, *args = params['command']
            flags = {'libreoffice': ('--calc', '--writer', '--impress')}
            app_args = [arg if arg in flags.get(app, ()) else guest(arg) for arg in args]
            opening.append({'type': 'launch', 'app': 'file-manager' if app == 'nautilus' else app, 'args': app_args})
        elif kind in ('command', 'execute') and isinstance(params.get('command'), list):
            command = params['command']
            if command[:2] == ['mkdir', '-p'] and len(command) == 3:
                opening.append({'type': 'mkdir', 'path': guest(command[2])})
            elif command[0] == 'unzip' and len(command) == 4 and command[2] == '-d':
                opening.append({'type': 'unzip', 'path': guest(command[1]), 'directory': guest(command[3])})
            elif command[:2] == ['/bin/bash', '-c'] and len(command) == 3:
                match = re.fullmatch(r'cd (/home/user/[a-zA-Z0-9_./-]+) && unzip -q ([a-zA-Z0-9_.-]+\.zip)', command[2])
                if not match:
                    raise ValueError('No container setup for ' + kind)
                directory, archive = match.groups()
                opening.append({'type': 'unzip', 'path': guest(str(PurePosixPath(directory) / archive)),
                                'directory': guest(directory)})
            else:
                raise ValueError('No container setup for ' + kind)
        elif kind in ('activate_window', 'sleep'):
            row = post_step(config)
            launch = next((row for row in reversed(opening) if row['type'] == 'launch'), None)
            if row['type'] == 'activate' and row['title'] == 'Visual Studio Code' and launch and launch['app'] == 'code':
                row['app'] = 'code'
            opening.append(row)
        else:
            raise ValueError('No container setup for ' + kind)
    eval_config = task['evaluator']
    result = eval_config.get('result') or {}
    expected = eval_config.get('expected') or {}
    func = eval_config['func']
    if not isinstance(func, str) or func not in METRICS:
        raise ValueError('No file evaluator port for ' + str(func))
    if (result.get('type') != 'vm_file' or result.get('multi') or result.get('time_suffix')
            or not isinstance(result.get('path'), str)):
        raise ValueError('No result transport for these checker files')
    if expected and (expected.get('type') not in ('cloud_file', 'local_file', 'rule')
                     or (expected.get('multi') and expected.get('type') != 'cloud_file')):
        raise ValueError('No expected data transport for this evaluator')
    if not any(row['type'] == 'launch' for row in opening):
        raise ValueError('Setup opens no local application')
    path = guest(result['path'])
    post = post_plan(eval_config.get('postconfig') or [], path)
    return {'setup': opening, 'post': post, 'result': path, 'func': func}


def metric(root, name):
    # Load the selected upstream module without initializing unused browser and cloud evaluators.
    for package in ('desktop_env', 'desktop_env.evaluators', 'desktop_env.evaluators.metrics'):
        module = types.ModuleType(package)
        module.__path__ = [str(root.joinpath(*package.split('.')))]
        sys.modules[package] = module
    if METRICS[name] == 'docs':
        lazy_ocr = types.ModuleType('easyocr')
        def reader(*args, **kwargs):
            del sys.modules['easyocr']
            return importlib.import_module('easyocr').Reader(*args, **kwargs)
        lazy_ocr.Reader = reader
        sys.modules['easyocr'] = lazy_ocr
    module = importlib.import_module('desktop_env.evaluators.metrics.' + METRICS[name])
    return getattr(module, name)


def expected_arg(root, expected, cache, directory):
    kind = expected['type']
    if kind == 'rule':
        return expected['rules']
    if kind == 'local_file':
        source = (root / expected['path']).resolve(strict=True)
        if not source.is_relative_to(root):
            raise ValueError('Expected file is outside the pinned checkout')
        output = directory / Path(expected['dest']).name
        shutil.copyfile(source, output)
        return str(output)
    if kind != 'cloud_file':
        raise ValueError('Unknown expected data type')

    if expected.get('multi'):
        paths, names = expected['path'], expected['dest']
        checksums = expected.get('sha256') or [None] * len(paths)
    else:
        paths, names, checksums = [expected['path']], [expected['dest']], [expected.get('sha256')]
    selected = set(expected.get('gives', [0]))
    files = []
    for index, (path, name, checksum) in enumerate(zip(paths, names, checksums, strict=True)):
        source = file_for(path, cache)
        if checksum and asset_digest(source) != checksum.lower():
            raise ValueError('Upstream reference failed SHA-256 verification')
        output = directory / Path(name).name
        shutil.copyfile(source, output)
        if index in selected:
            files.append(str(output))
    return files[0] if len(files) == 1 else files


def task_at(root, entry):
    return json.loads((root / 'evaluation_examples/examples' / entry['domain'] / (entry['id'] + '.json')).read_text())


def asset_digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def run(root, mode, args, sample_path):
    sample = json.loads(sample_path.read_text())
    head_file = root / '.git/HEAD'
    head = head_file.read_text().strip() if head_file.is_file() else ''
    if not re.fullmatch(r'[0-9a-f]{40}', head):
        head = subprocess.check_output(['git', '-C', root, 'rev-parse', 'HEAD'], text=True).strip()
    if head != sample['upstream']:
        raise ValueError('Check out the frozen OSWorld revision')
    if mode == 'inventory':
        result = []
        for entry in sample['tasks']:
            try:
                port = plan(task_at(root, entry))
                result.append({**entry, 'eligible': True, 'metric': port['func']})
            except (ValueError, SyntaxError, TypeError, KeyError) as error:
                result.append({**entry, 'eligible': False, 'reason': str(error)})
        return result
    ident, cache = args[:2]
    entry = next(entry for entry in sample['tasks'] if entry['id'] == ident)
    task = task_at(root, entry)
    port = plan(task)
    cache = Path(cache)
    if mode == 'prepare':
        for row in port['setup']:
            if row['type'] == 'download':
                asset = file_for(row.pop('url'), cache)
                row.update({'asset': str(asset), 'sha256': asset_digest(asset)})
        return {**port, 'instruction': task['instruction']}
    if mode == 'evaluate':
        actual = Path(args[2])
        config = task['evaluator']
        evaluator = metric(root, config['func'])
        with tempfile.TemporaryDirectory(dir=cache.parent) as tmp:
            arguments = [str(actual)] if actual.is_file() else [None]
            if config.get('expected'):
                arguments.append(expected_arg(root, config['expected'], cache, Path(tmp)))
            score = float(evaluator(*arguments, **config.get('options', {})))
        if not 0 <= score <= 1:
            raise ValueError('Evaluator returned a score outside 0–1')
        return {'score': score, 'success': score == 1, 'metric': config['func']}
    raise ValueError('Unknown port operation')


if __name__ == '__main__':
    root, mode, *args = sys.argv[1:]
    sample_path = HERE / 'sample.json'
    if args[:1] == ['--sample']:
        sample_path = Path(args[1])
        args = args[2:]
    print(json.dumps(run(Path(root).resolve(), mode, args, sample_path)))
