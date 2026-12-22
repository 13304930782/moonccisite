"""Convert only verified numeric legacy targets. Write the result to a staging file."""
from pathlib import Path
import re
import sys
import urllib.parse

def direct(text, urls):
    for post_id in ('15', '16', '17'):
        slug = urls[post_id]
        if not re.fullmatch(r'[a-z0-9_%-]+', slug) or not re.search('[a-z]', slug):
            raise ValueError('Unexpected article slug')
        target = 'https://moooncci.cn/article/'
        old = 'return 301 ' + target + post_id
        for suffix in (';', '$is_args$args;'):
            if text.count(old + suffix) != 1:
                raise ValueError('Unexpected redirects for ' + post_id)
            text = text.replace(old + suffix, 'return 301 ' + target + urllib.parse.quote(slug) + suffix)
    return text

if __name__ == '__main__':
    import json
    config, mapping, output = map(Path, sys.argv[1:])
    with output.open('x', encoding='utf-8', newline='\n') as out:
        out.write(direct(config.read_text(encoding='utf-8'), json.loads(mapping.read_text())))
