"""UNO document facts and bounded operations for the focused LibreOffice window."""
import json
import re
import sys
from itertools import islice
from pathlib import Path
import uno


def selected_document(title):
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', local)
    context = resolver.resolve('uno:socket,host=127.0.0.1,port=2002;urp;StarOffice.ComponentContext')
    desk = context.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop', context)
    doc = desk.getCurrentComponent()
    if doc is None or not doc.getTitle() or not title or doc.getTitle().casefold() not in title.casefold():
        raise ValueError('The UNO document must match the focused window.')
    return doc


def quoted(value):
    return json.dumps(str(value)[:340], ensure_ascii=False)


def sheet(doc, request):
    controller = doc.getCurrentController()
    name = request.get('sheet')
    return doc.Sheets.getByName(name) if name is not None else controller.getActiveSheet()


def cell(sheet, name):
    if not isinstance(name, str) or not re.fullmatch(r'[A-Z]{1,3}[1-9][0-9]{0,5}', name):
        raise ValueError('Provide one A1-style cell reference.')
    return sheet.getCellRangeByName(name)


def see(doc, request):
    if doc.supportsService('com.sun.star.sheet.SpreadsheetDocument'):
        current = sheet(doc, request)
        start = cell(current, request.get('cell', 'A1')).getCellAddress()
        body = current.getCellRangeByPosition(start.Column, start.Row, min(16383, start.Column + 8),
                                              min(1048575, start.Row + 17)).getFormulaArray()
        lines = [f'{start.Row + index + 1} row ' + ' | '.join(quoted(item) for item in row)
                 for index, row in enumerate(body) if any(row)]
        return ['sheet ' + quoted(current.Name) + ' from ' + request.get('cell', 'A1'),
                'sheets ' + ', '.join(doc.Sheets.getElementNames()[:30]), *lines]
    if doc.supportsService('com.sun.star.text.TextDocument'):
        cursor = doc.Text.createTextCursor()
        cursor.gotoStart(False)
        if not cursor.goRight(6000, True):
            cursor.gotoEnd(True)
        return [f'{i} paragraph {quoted(text)}' for i, text in enumerate(cursor.getString().splitlines()[:80], 1)]
    if doc.supportsService('com.sun.star.presentation.PresentationDocument'):
        pages = doc.getDrawPages()
        controller = doc.getCurrentController()
        current_page = controller.getCurrentPage()
        active = next((i + 1 for i in range(pages.getCount()) if pages.getByIndex(i) == current_page), 1)
        index = request.get('slide', active)
        if type(index) is not int or not 1 <= index <= pages.getCount():
            raise ValueError('Slide number is outside the presentation.')
        page = pages.getByIndex(index - 1)
        def shapes(container, prefix=''):
            for i in range(min(40, container.getCount())):
                item = container.getByIndex(i)
                pos, size = item.getPosition(), item.getSize()
                number = prefix + str(i + 1)
                yield (f'{number} shape {quoted(item.ShapeType)} {quoted(getattr(item, "String", ""))}'
                       f' [{pos.X},{pos.Y} {size.Width}x{size.Height}]')
                if item.ShapeType == 'com.sun.star.drawing.GroupShape':
                    yield from shapes(item, number + '.')
        return [f'slide {index} of {pages.getCount()}, active {active}, {page.Width}x{page.Height} in 1/100 mm',
                *islice(shapes(page), 80)]
    raise ValueError('UNO document type is unavailable.')


def act(doc, request):
    op = request['op']
    if op == 'save':
        if not doc.hasLocation() or not doc.URL.startswith('file:'):
            raise ValueError('Save As is available through the desktop.')
        local = Path(uno.fileUrlToSystemPath(doc.URL)).resolve()
        if not local.is_relative_to(Path('/home/hopper')):
            raise ValueError('Save the document under the task home.')
        doc.store()
        return not doc.isModified() and local.is_file()
    if op in ('cell', 'cells'):
        if not doc.supportsService('com.sun.star.sheet.SpreadsheetDocument'):
            raise ValueError('Open a Calc document before editing cells.')
        current = sheet(doc, request)
        start = cell(current, request['cell']).getCellAddress()
        values = [[request.get('value')]] if op == 'cell' else request.get('values', [])
        if (not isinstance(values, list) or not 1 <= len(values) <= 80
                or any(not isinstance(row, list) or not 1 <= len(row) <= 30 or len(row) != len(values[0])
                       or any(type(item) not in (str, int, float) or len(str(item)) > 2000 for item in row)
                       for row in values)):
            raise ValueError('Provide a rectangular grid of up to 80 rows and 30 columns.')
        formulas = tuple(tuple(str(item) for item in row) for row in values)
        target = current.getCellRangeByPosition(start.Column, start.Row, start.Column + len(formulas[0]) - 1,
                                                start.Row + len(formulas) - 1)
        target.setFormulaArray(formulas)
        actual = target.getFormulaArray()
        def equivalent(observed, requested):
            if isinstance(requested, str):
                return observed == requested
            try:
                return float(observed) == requested
            except ValueError:
                return False
        return all(equivalent(a, b) for got, wanted in zip(actual, values, strict=True)
                   for a, b in zip(got, wanted, strict=True))
    if op == 'page':
        if not doc.supportsService('com.sun.star.presentation.PresentationDocument'):
            raise ValueError('Open an Impress document before selecting a slide.')
        pages = doc.getDrawPages()
        index = request.get('slide')
        if type(index) is not int or not 1 <= index <= pages.getCount():
            raise ValueError('Slide number is outside the presentation.')
        controller = doc.getCurrentController()
        page = pages.getByIndex(index - 1)
        controller.setCurrentPage(page)
        return controller.getCurrentPage() == page
    if op == 'replace':
        if not doc.supportsService('com.sun.star.text.TextDocument'):
            raise ValueError('Open a Writer document before replacing text.')
        find, replacement = request.get('find'), request.get('value')
        if not isinstance(find, str) or not 1 <= len(find) <= 340 or not isinstance(replacement, str) or len(replacement) > 2000:
            raise ValueError('Provide the exact text and its replacement.')
        descriptor = doc.createSearchDescriptor()
        descriptor.SearchString = find
        descriptor.SearchCaseSensitive = True
        matches = doc.findAll(descriptor)
        if not matches or matches.getCount() != 1:
            raise ValueError('The exact text must appear once.')
        match = matches.getByIndex(0)
        match.setString(replacement)
        return match.getString() == replacement
    raise ValueError('Unknown document operation.')


if __name__ == '__main__':
    request = json.load(sys.stdin)
    try:
        doc = selected_document(request['title'])
        result = {'source': 'uno'}
        if request.get('op'):
            result['verified'] = act(doc, request)
        else:
            result['view'] = '\n'.join(see(doc, request))
    except Exception as error:
        result = {'error': str(error).splitlines()[0][:320]}
    print(json.dumps(result))
