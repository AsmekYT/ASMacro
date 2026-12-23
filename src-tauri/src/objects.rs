use serde::Serialize;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct ColorObject {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub count: u32,
}

struct Run {
    y: usize,
    x0: usize,
    x1: usize,
    n: u32,
}

fn find(p: &mut [usize], mut a: usize) -> usize {
    while p[a] != a {
        p[a] = p[p[a]];
        a = p[a];
    }
    a
}

fn union(p: &mut [usize], a: usize, b: usize) {
    let (ra, rb) = (find(p, a), find(p, b));
    if ra != rb {
        p[ra.max(rb)] = ra.min(rb);
    }
}

pub fn sort_and_limit(objects: &mut Vec<ColorObject>, max_objects: usize) {
    objects.sort_unstable_by_key(|b| (std::cmp::Reverse(b.count), b.y, b.x));
    if max_objects > 0 {
        objects.truncate(max_objects);
    }
}

#[allow(clippy::too_many_arguments)]
pub fn objects_from_rgba(
    raw: &[u8],
    w: u32,
    h: u32,
    target: [u8; 3],
    tolerance: u32,
    merge_gap: u32,
    min_pixels: u32,
    max_objects: usize,
) -> Vec<ColorObject> {
    let (w, h) = (w as usize, h as usize);
    if w == 0 || h == 0 || raw.len() < w * h * 4 {
        return Vec::new();
    }
    let reach = merge_gap as usize + 1;
    let mut runs: Vec<Run> = Vec::new();
    let mut row_start: Vec<usize> = Vec::with_capacity(h + 1);
    for (y, row) in raw[..w * h * 4].chunks_exact(w * 4).enumerate() {
        row_start.push(runs.len());
        let mut cur: Option<Run> = None;
        for (x, px) in row.as_chunks::<4>().0.iter().enumerate() {
            let d = px[0].abs_diff(target[0]) as u32
                + px[1].abs_diff(target[1]) as u32
                + px[2].abs_diff(target[2]) as u32;
            if d > tolerance {
                continue;
            }
            match &mut cur {
                Some(r) if x - r.x1 <= reach => {
                    r.x1 = x;
                    r.n += 1;
                }
                _ => {
                    if let Some(r) = cur.take() {
                        runs.push(r);
                    }
                    cur = Some(Run {
                        y,
                        x0: x,
                        x1: x,
                        n: 1,
                    });
                }
            }
        }
        runs.extend(cur);
    }
    row_start.push(runs.len());

    let mut parent: Vec<usize> = (0..runs.len()).collect();
    for y in 1..h {
        for py in y.saturating_sub(reach)..y {
            let (mut j, end) = (row_start[py], row_start[py + 1]);
            for i in row_start[y]..row_start[y + 1] {
                let (a0, a1) = (runs[i].x0, runs[i].x1);
                while j < end && runs[j].x1 + reach < a0 {
                    j += 1;
                }
                let mut k = j;
                while k < end && runs[k].x0 <= a1 + reach {
                    union(&mut parent, i, k);
                    k += 1;
                }
            }
        }
    }

    let mut acc: Vec<(usize, usize, usize, usize, u32)> = vec![(0, 0, 0, 0, 0); runs.len()];
    for (i, r) in runs.iter().enumerate() {
        let e = &mut acc[find(&mut parent, i)];
        if e.4 == 0 {
            *e = (r.x0, r.y, r.x1, r.y, 0);
        }
        e.0 = e.0.min(r.x0);
        e.2 = e.2.max(r.x1);
        e.3 = r.y;
        e.4 += r.n;
    }
    let min = min_pixels.max(1);
    let mut out: Vec<ColorObject> = acc
        .into_iter()
        .filter(|b| b.4 >= min)
        .map(|(x0, y0, x1, y1, n)| ColorObject {
            x: x0 as i32,
            y: y0 as i32,
            w: (x1 - x0 + 1) as u32,
            h: (y1 - y0 + 1) as u32,
            count: n,
        })
        .collect();
    sort_and_limit(&mut out, max_objects);
    out
}
