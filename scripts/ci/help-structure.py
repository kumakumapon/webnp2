"""Compare the active markup, attributes and script/style contents of two help pages."""
import subprocess
import sys
from html.parser import HTMLParser


class Structure(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.items = []
        self.literal = False

    def handle_starttag(self, tag, attrs):
        self.items.append(('open', tag, attrs))
        if tag in ('script', 'style', 'textarea', 'title'):
            self.literal = True

    def handle_endtag(self, tag):
        self.items.append(('close', tag))
        if tag in ('script', 'style', 'textarea', 'title'):
            self.literal = False

    def handle_data(self, data):
        if self.literal:
            self.items.append(('literal', data))
        elif data.strip():
            self.items.append(('text',))

    def handle_decl(self, data):
        self.items.append(('decl', data))

    def handle_comment(self, data):
        self.items.append(('comment', data))


def page(revision):
    parser = Structure()
    parser.feed(subprocess.check_output(['git', 'show', revision + ':public/help.html'], encoding='utf-8'))
    parser.close()
    return parser.items


if __name__ == '__main__':
    sys.exit(0 if page(sys.argv[1]) == page(sys.argv[2]) else 1)
