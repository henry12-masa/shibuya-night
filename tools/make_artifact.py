# index.html から Artifact 用の artifact.html を作る(doctype/head/body を外し、title と本文だけ残す)
import re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
s = (root / 'index.html').read_text(encoding='utf-8')
title = re.search(r'<title>.*?</title>', s).group(0)
body = s.split('<!--BEGIN-->')[1].split('<!--END-->')[0]
body = body.replace('</head>\n<body>\n', '')
(root / 'artifact.html').write_text(title + '\n' + body, encoding='utf-8')
print('ok', len(title + body))
