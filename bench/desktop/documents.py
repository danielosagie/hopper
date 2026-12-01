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


A1 = r'[A-Z]{1,3}[1-9][0-9]{0,6}'
MAX_ROWS, MAX_COLUMNS = 80, 30


def selected_range(current, reference):
    if not isinstance(reference, str) or not re.fullmatch(A1 + '(?::' + A1 + ')?', reference, re.I):
        raise ValueError('Provide an A1 cell or range such as B2:D10.')
    target = current.getCellRangeByName(reference.upper())
    address = target.getRangeAddress()
    rows = address.EndRow - address.StartRow + 1
    columns = address.EndColumn - address.StartColumn + 1
    if not (1 <= rows <= MAX_ROWS and 1 <= columns <= MAX_COLUMNS):
        raise ValueError('Provide a range of up to 80 rows and 30 columns.')
    return target, address, rows, columns


def writer_paragraphs(doc):
    contents = doc.Text.createEnumeration()
    while contents.hasMoreElements():
        element = contents.nextElement()
        if element.supportsService('com.sun.star.text.Paragraph'):
            yield element


def see(doc, request):
    if doc.supportsService('com.sun.star.sheet.SpreadsheetDocument'):
        current = sheet(doc, request)
        reference = request.get('cell', 'A1')
        target, address, _, _ = selected_range(current, reference)
        if ':' not in reference:
            target = current.getCellRangeByPosition(address.StartColumn, address.StartRow,
                                                    min(16383, address.StartColumn + 8),
                                                    min(1048575, address.StartRow + 17))
        body = target.getFormulaArray()
        lines = []
        available = 18000
        for index, row in enumerate(body, address.StartRow + 1):
            if any(row) or ':' in reference:
                line = f'{index} row ' + ' | '.join(quoted(item) for item in row)
                if len(line) > available:
                    lines.append('Read a smaller range to see the remaining cells.')
                    break
                lines.append(line)
                available -= len(line)
        return ['sheet ' + quoted(current.Name) + ' from ' + reference,
                'sheets ' + ', '.join(doc.Sheets.getElementNames()[:30]), *lines]
    if doc.supportsService('com.sun.star.text.TextDocument'):
        start = request.get('paragraph', 1)
        if type(start) is not int or not 1 <= start <= 10000:
            raise ValueError('Provide a paragraph number between 1 and 10000.')
        styles = doc.getStyleFamilies().getByName('ParagraphStyles').getElementNames()
        lines = ['paragraph styles ' + ', '.join(styles[:80])]
        for i, paragraph in enumerate(islice(writer_paragraphs(doc), start - 1, start + 39), start):
            lines.append(f'{i} paragraph {quoted(paragraph.String)} style {quoted(paragraph.ParaStyleName)}')
        return lines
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


def save_path(doc):
    if doc.hasLocation() and doc.URL.startswith('file:'):
        local = Path(uno.fileUrlToSystemPath(doc.URL)).resolve()
        if local.is_relative_to(Path('/home/hopper')):
            return local
    return None


def act(doc, request):
    op = request['op']
    if op == 'save':
        if not doc.hasLocation() or not doc.URL.startswith('file:'):
            raise ValueError('Save As is available through the desktop.')
        local = save_path(doc)
        if local is None:
            raise ValueError('Save the document under the task home.')
        doc.store()
        return not doc.isModified() and local.is_file()
    if op in ('cell', 'cells'):
        if not doc.supportsService('com.sun.star.sheet.SpreadsheetDocument'):
            raise ValueError('Open a Calc document before editing cells.')
        current = sheet(doc, request)
        reference = request.get('cell')
        target, address, rows, columns = selected_range(current, reference)
        values = [[request.get('value')]] if op == 'cell' else request.get('values', [])
        if (not isinstance(values, list) or not 1 <= len(values) <= 80
                or any(not isinstance(row, list) or not 1 <= len(row) <= 30 or len(row) != len(values[0])
                       or any(type(item) not in (str, int, float) or len(str(item)) > 2000 for item in row)
                       for row in values)):
            raise ValueError('Provide a rectangular grid of up to 80 rows and 30 columns.')
        formulas = tuple(tuple(str(item) for item in row) for row in values)
        shape = (len(formulas), len(formulas[0]))
        if ':' in reference and shape != (rows, columns):
            raise ValueError('The cell grid must match the specified range.')
        if ':' not in reference:
            target = current.getCellRangeByPosition(address.StartColumn, address.StartRow,
                                                    address.StartColumn + shape[1] - 1, address.StartRow + shape[0] - 1)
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
    if op == 'paragraphs':
        if not doc.supportsService('com.sun.star.text.TextDocument'):
            raise ValueError('Open a Writer document before styling paragraphs.')
        start = request.get('paragraph')
        end = request.get('endParagraph', start)
        style = request.get('style')
        if type(start) is not int or type(end) is not int or not (1 <= start <= end <= 10000 and end - start < 80):
            raise ValueError('Provide a range of up to 80 paragraph numbers.')
        styles = doc.getStyleFamilies().getByName('ParagraphStyles')
        if not isinstance(style, str) or not styles.hasByName(style):
            raise ValueError('Provide an existing Writer paragraph style name.')
        paragraphs = list(islice(writer_paragraphs(doc), start - 1, end))
        if len(paragraphs) != end - start + 1:
            raise ValueError('The paragraph range extends beyond the document.')
        for paragraph in paragraphs:
            paragraph.setPropertyValue('ParaStyleName', style)
        return all(paragraph.getPropertyValue('ParaStyleName') == style for paragraph in paragraphs)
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
        op = request.get('op')
        read_cells = op == 'cell' and 'value' not in request or op == 'cells' and 'values' not in request
        if op and not read_cells:
            result['verified'] = act(doc, request)
        else:
            result['view'] = '\n'.join(see(doc, request))
            result['canSave'] = save_path(doc) is not None
    except Exception as error:
        result = {'error': str(error).splitlines()[0][:320]}
    print(json.dumps(result))
