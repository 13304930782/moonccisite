"""Isolated log-format test. B2 input variables come from fixed lab cases."""
import json, pathlib, tempfile, socket, subprocess, time, urllib.request, urllib.error, os
base=pathlib.Path(__file__).parent
binary=os.environ.get('NGINX_BIN','nginx')
with tempfile.TemporaryDirectory() as d:
    root=pathlib.Path(d)
    (root/'logs').mkdir()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    maps=(base/'http.conf.example').read_text().replace('$realip_remote_addr','$testpeer')
    (root/'peers.geo').write_text('198.51.100.0/24 1;\n')
    maps=maps.replace('/etc/nginx/mooncci/includes/esa-peers.geo',str(root/'peers.geo')).replace('$scheme:$host','$testscheme:$host')
    site=(base/'site.inc.example').read_text().replace('/var/log/mooncci-access',d).replace(' buffer=32k flush=5s','')
    config=f'''
pid {root}/logs/nginx.pid;
daemon off;
master_process off;
error_log stderr warn;
events {{}}
http {{
    client_body_temp_path {root}/body;
    proxy_temp_path {root}/proxy;
    fastcgi_temp_path {root}/fastcgi;
    uwsgi_temp_path {root}/uwsgi;
    scgi_temp_path {root}/scgi;
    map $uri $testscheme {{ default https; /http http; }}
    map $uri $esa_peer {{ default 1; /gateway 0; /direct 0; }}
    map $uri $esa_verified {{ default 1; /bad 0; /direct 0; /gateway 0; }}
    map $uri $testpeer {{ default 192.0.2.2; /gateway 107.174.123.42; /v6 2001:db8::5; }}
    map $uri $esa_client {{ default 203.0.113.8; /fallback 192.0.2.2; /v6 2001:db8::5; /bad 192.0.2.2; /edge 198.51.100.1; /direct 192.0.2.2; }}
    {maps}
    server {{
        listen 127.0.0.1:{port};
        {site}
        location = /api/auth/login {{return 429;}}
        location = /api/auth/limited {{proxy_pass http://127.0.0.1:{port}/test-upstream;}}
        location = /test-upstream {{access_log off; add_header RateLimit-Remaining 0 always; add_header RateLimit-Policy "10;w=900" always; return 429;}}
        location = /api/admin/access-security {{proxy_pass http://127.0.0.1:{port}/test-admin;}}
        location = /test-admin {{access_log off; add_header RateLimit-Remaining 0 always; add_header RateLimit-Policy "40;w=60" always; return 429;}}
        location = /home {{proxy_pass http://127.0.0.1:{port}/test-home;}}
        location = /test-home {{access_log off; add_header RateLimit-Remaining 0 always; add_header RateLimit-Policy "120;w=60" always; return 429;}}
        location = /nonexhausted {{proxy_pass http://127.0.0.1:{port}/test-other;}}
        location = /test-other {{access_log off; add_header RateLimit-Remaining 3 always; add_header RateLimit-Policy "120;w=60" always; return 429;}}
        location = /image.bmp {{access_log /dev/null;
            {site}
            return 200;}}
        location = /api/electricity/rss/feed.xml {{access_log off;return 200;}}
        location ^~ /api/mail-setup/ {{access_log off;return 200;}}
        location / {{return 200;}}
    }}
}}'''
    (root/'test.conf').write_text(config)
    cmd=[binary,'-p',d+'/', '-c',str(root/'test.conf')]
    subprocess.run(cmd+['-t'],check=True)
    proc=subprocess.Popen(cmd)
    try:
        for _ in range(80):
            if (root/'logs/nginx.pid').exists():break
            time.sleep(.025)
        for path in ['/','/fallback','/v6','/gateway','/direct','/bad','/api/auth/login','/assets/DO_NOT_STORE.js','/api/auth/limited','/api/admin/access-security','/home','/nonexhausted','/edge','/image.bmp','/api/electricity/rss/feed.xml','/api/mail-setup/profile','/http','/wronghost']:
            req=urllib.request.Request(f'http://127.0.0.1:{port}'+path+'?code=DO_NOT_STORE',headers={'Host':'other.invalid' if path=='/wronghost' else 'moooncci.cn','Cookie':'DO_NOT_STORE','Authorization':'DO_NOT_STORE','X-Mooncci-Origin':'DO_NOT_STORE'})
            try: urllib.request.urlopen(req,timeout=2).close()
            except urllib.error.HTTPError as ex: assert ex.code==429
    finally:
        proc.terminate()
        proc.wait(timeout=4)
    raw=(root/'requests.jsonl').read_text()
    assert 'DO_NOT_STORE' not in raw
    rows=[json.loads(l) for l in raw.splitlines()]
    assert [r[5] for r in rows[:9]]==['esa','esa','esa','gateway','direct','unverified','esa','esa','esa']
    assert [r[6] for r in rows[:6]]==['203.0.113.8','-','-','203.0.113.8','192.0.2.2','-'],rows
    assert rows[6][3]==429 and rows[6][7]=='unknown' and rows[7][2]=='/assets/*'
    assert rows[8][3]==429 and rows[8][7]=='10/900'
    assert len(rows)==14 and [r[7] for r in rows[9:12]]==['40/60','120/60','unknown']
    assert rows[12][6]=='-' and rows[13][6]=='203.0.113.8'
    if os.environ.get('MOONCCI_QA_NGINX'):
        qa=pathlib.Path(os.environ['MOONCCI_QA_SOCKET']).parent
        assert qa.parent==pathlib.Path('/private/tmp') and qa.name.startswith('mc-security.')
        (qa/'real.jsonl').write_text(raw)
    print('PASS Nginx log: 18 inbound, 14 logged once, 4 excluded, fallback, gateway, direct, unverified, 429 with/without policy and credential exclusion')
