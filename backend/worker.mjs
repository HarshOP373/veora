
const categories = {
    All: 'fashion clothes footwear',
    Men: 'mens clothing classic fashion',
    Women: 'womens clothing classic fashion',
    Baggy: 'baggy jeans trousers',
    Bootcut: 'bootcut jeans pants',
    Pants: 'tailored trousers chinos wide leg pants',
    Kurtas: 'Indian kurta kurti ethnic wear',
    Footwear: 'loafers sneakers boots shoes',
    Shirts: 'linen oxford shirts',
    Knitwear: 'knitted polo cardigan sweater',
    Dresses: 'classic dresses co ord sets',
    Outerwear: 'blazers jackets coats'
};

const TTL = 86400;
const LIMIT = 90;

const txt = (x, n = 300) =>
    String(x ?? '').slice(0, n);

const num = x =>
    typeof x === 'number' &&
    Number.isFinite(x) &&
    x >= 0 && x < 1e8 ? x : null;

function safe(x, img = false) {
    if (typeof x !== 'string') return '';

    if (
        img &&
        x.length < 250000 &&
        /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(x)
    ) return x;

    try {
        const u = new URL(x);
        return u.protocol === 'https:' &&
            !u.username &&
            !u.password ? u.href : '';
    } catch {
        return '';
    }
}

async function hash(s) {
    return Array.from(
        new Uint8Array(
            await crypto.subtle.digest(
                'SHA-256',
                new TextEncoder().encode(s)
            )
        ),
        x => x.toString(16).padStart(2, '0')
    ).join('').slice(0, 24);
}

async function products(raw) {
    if (!Array.isArray(raw.shopping_results)) {
        throw Error('Unexpected shopping response.');
    }

    const out = [];
    const seen = new Set();

    for (const p of raw.shopping_results.slice(0, 40)) {
        if (!p || !p.title) continue;

        const catalog = txt(
            p.catalog_id || p.product_id, 80
        );

        const title = txt(p.title);
        const source = txt(p.source, 100);

        const id = await hash(
            title + '|' + source + '|' +
            catalog + '|' + txt(p.link)
        );

        if (seen.has(id)) continue;
        seen.add(id);

        let link = safe(p.link);
        let google = safe(p.product_link);

        if (
            link &&
            /^(www\.)?google\.(com|co\.in)$/.test(
                new URL(link).hostname
            )
        ) {
            google = link;
            link = '';
        }

        if (!google) {
            google = 'https://www.google.com/search?' +
                new URLSearchParams({
                    tbm: 'shop',
                    gl: 'in',
                    q: title + ' ' + source
                });
        }

        out.push({
            id,
            title,
            source,
            price: txt(p.price, 80),
            amount: num(p.extracted_price),
            image: safe(p.thumbnail, true),
            rating: num(p.rating),
            reviews: num(p.reviews),
            catalog: /^\d{1,40}$/.test(catalog)
                ? catalog : '',
            link,
            google,
            delivery: txt(p.delivery, 150)
        });
    }

    return out;
}

function offers(raw) {
    if (!raw.product_results) {
        throw Error('Unexpected seller response.');
    }

    return (
        Array.isArray(raw.product_results.stores)
            ? raw.product_results.stores
            : []
    ).slice(0, 40).filter(Boolean).map(p => ({
        name: txt(p.name, 100),
        title: txt(p.title),
        price: txt(p.price, 80),
        amount: num(p.extracted_price),
        link: safe(p.link),
        shipping: txt(p.shipping, 150)
    }));
}

const month = () =>
    new Date().toISOString().slice(0, 7);

async function used(db, m) {
    return (
        await db.prepare(
            'SELECT n FROM usage WHERE month=?'
        ).bind(m).first()
    )?.n || 0;
}

async function fetchData(
    env, endpoint, params, transform
) {
    const db = env.DB;
    const m = month();
    const now = Math.floor(Date.now() / 1000);

    const key = await hash(
        endpoint + ':' + JSON.stringify(params)
    );

    const row = await db.prepare(
        'SELECT ts,data FROM cache WHERE k=?'
    ).bind(key).first();

    let n = await used(db, m);

    const cached = (warning = '') => ({
        items: JSON.parse(row.data),
        updated: row.ts,
        cached: true,
        stale: now - row.ts >= TTL,
        warning,
        used: n,
        limit: LIMIT
    });

    if (row && now - row.ts < TTL) {
        return cached();
    }

    if (!env.SCRAPEDO_TOKEN) {
        if (row) return cached('API key not configured.');

        throw Error(
            'API key not configured on the Worker.'
        );
    }

    const r = await db.prepare(
        `INSERT INTO usage(month,n)
         VALUES (?,1)
         ON CONFLICT(month)
         DO UPDATE SET n=n+1
         WHERE n<?
         RETURNING n`
    ).bind(m, LIMIT).first();

    if (!r) {
        if (row) {
            return cached(
                'Monthly request cap reached. Showing older results.'
            );
        }

        throw Error(
            'Monthly request cap reached. Try a previously searched collection.'
        );
    }

    n = r.n;

    try {
        const u = new URL(
            'https://api.scrape.do/plugin/google/' +
            endpoint
        );

        u.search = new URLSearchParams({
            ...params,
            token: env.SCRAPEDO_TOKEN,
            gl: 'in',
            hl: 'en',
            google_domain: 'google.co.in',
            device: 'desktop'
        });

        const response = await fetch(u, {
            headers: {
                Accept: 'application/json'
            },
            signal: AbortSignal.timeout(45000)
        });

        if (!response.ok) {
            throw Error(
                'Scrape.do returned HTTP ' +
                response.status +
                '. Check key, credits and endpoint availability.'
            );
        }

        const raw = await response.json();

        if (!raw || raw.error) {
            throw Error(
                'Scrape.do returned an error. Check your dashboard.'
            );
        }

        const items = await transform(raw);
        let data = JSON.stringify(items);

        if (
            new TextEncoder().encode(data).length >
            1500000
        ) {
            for (const p of items) {
                if (p.image?.startsWith('data:')) {
                    p.image = '';
                }
            }

            data = JSON.stringify(items);
        }

        await db.prepare(
            `INSERT INTO cache(k,ts,data)
             VALUES(?,?,?)
             ON CONFLICT(k)
             DO UPDATE SET
             ts=excluded.ts,
             data=excluded.data`
        ).bind(key, now, data).run();

        return {
            items,
            updated: now,
            cached: false,
            stale: false,
            used: n,
            limit: LIMIT
        };

    } catch (e) {
        const warning =
            'Live retrieval failed. Check Scrape.do account and Worker logs.';

        if (row) return cached(warning);

        throw Error(warning);
    }
}

export default {
    async fetch(req, env) {
        const origin = req.headers.get('Origin');

        const allowed = String(
            env.SITE_ORIGIN || ''
        ).replace(/\/$/, '');

        const cors =
            origin && origin === allowed
                ? {
                    'Access-Control-Allow-Origin': origin,
                    'Vary': 'Origin'
                }
                : {};

        const reply = (data, status = 200) =>
            new Response(JSON.stringify(data), {
                status,
                headers: {
                    ...cors,
                    'Content-Type':
                        'application/json; charset=utf-8',
                    'Cache-Control': 'no-store',
                    'X-Content-Type-Options': 'nosniff'
                }
            });

        if (!allowed || origin !== allowed) {
            return reply({
                error: 'Site origin not authorized.'
            }, 403);
        }

        if (req.method === 'OPTIONS') {
            return new Response(null, {
                status: 204,
                headers: {
                    ...cors,
                    'Access-Control-Allow-Methods':
                        'GET, OPTIONS'
                }
            });
        }

        if (req.method !== 'GET') {
            return reply({
                error: 'Method not allowed.'
            }, 405);
        }

        if (!env.DB) {
            return reply({
                error: 'D1 database binding DB missing.'
            }, 503);
        }

        const u = new URL(req.url);

        const val = (k, d = '') =>
            u.searchParams.get(k) || d;

        try {
            if (u.pathname === '/api/status') {
                return reply({
                    configured: !!env.SCRAPEDO_TOKEN,
                    used: await used(env.DB, month()),
                    limit: LIMIT
                });
            }

            if (u.pathname === '/api/search') {
                const c = val('category', 'All');

                const q = val('q')
                    .toLowerCase()
                    .trim()
                    .replace(/\s+/g, ' ')
                    .slice(0, 120);

                if (!Object.hasOwn(categories, c)) {
                    return reply({
                        error: 'Invalid category.'
                    }, 400);
                }

                return reply(
                    await fetchData(
                        env,
                        'shopping',
                        {
                            q: [q, categories[c]]
                                .filter(Boolean)
                                .join(' ')
                        },
                        products
                    )
                );
            }

            if (u.pathname === '/api/offers') {
                const id = val('id');

                if (!/^\d{1,40}$/.test(id)) {
                    return reply({
                        error: 'Product ID unavailable.'
                    }, 400);
                }

                return reply(
                    await fetchData(
                        env,
                        'shopping/product',
                        {
                            catalog_id: id,
                            q: val('q').slice(0, 200)
                        },
                        offers
                    )
                );
            }

            return reply({
                error: 'Not found'
            }, 404);

        } catch (e) {
            return reply({
                error: txt(e.message, 180)
            }, 502);
        }
    }
};
