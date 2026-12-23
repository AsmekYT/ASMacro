#[path = "../src/objects.rs"]
mod objects;

use objects::{objects_from_rgba, ColorObject};

const WHITE: [u8; 3] = [255, 255, 255];

fn img(w: usize, h: usize, pts: &[(usize, usize)]) -> Vec<u8> {
    let mut v = vec![0u8; w * h * 4];
    for &(x, y) in pts {
        let i = (y * w + x) * 4;
        v[i..i + 3].copy_from_slice(&WHITE);
    }
    v
}

#[test]
fn separate_objects_largest_first() {
    let pts: Vec<_> = (0..3)
        .map(|y| (8, y))
        .chain((2..6).map(|y| (1, y)))
        .collect();
    let b = objects_from_rgba(&img(10, 8, &pts), 10, 8, WHITE, 0, 0, 1, 0);
    assert_eq!(
        b,
        vec![
            ColorObject {
                x: 1,
                y: 2,
                w: 1,
                h: 4,
                count: 4
            },
            ColorObject {
                x: 8,
                y: 0,
                w: 1,
                h: 3,
                count: 3
            },
        ]
    );
}

#[test]
fn merge_gap_joins_broken_line() {
    let pts = [(3, 0), (3, 1), (3, 3), (3, 4)];
    assert_eq!(
        objects_from_rgba(&img(6, 6, &pts), 6, 6, WHITE, 0, 0, 1, 0).len(),
        2
    );
    let b = objects_from_rgba(&img(6, 6, &pts), 6, 6, WHITE, 0, 1, 1, 0);
    assert_eq!(
        b,
        vec![ColorObject {
            x: 3,
            y: 0,
            w: 1,
            h: 5,
            count: 4
        }]
    );
}

#[test]
fn merge_gap_joins_horizontal_gap() {
    let pts = [(0, 0), (1, 0), (4, 0), (5, 0)];
    assert_eq!(
        objects_from_rgba(&img(8, 1, &pts), 8, 1, WHITE, 0, 1, 1, 0).len(),
        2
    );
    let b = objects_from_rgba(&img(8, 1, &pts), 8, 1, WHITE, 0, 2, 1, 0);
    assert_eq!(
        b,
        vec![ColorObject {
            x: 0,
            y: 0,
            w: 6,
            h: 1,
            count: 4
        }]
    );
}

#[test]
fn diagonal_joins_and_min_pixels_drops_noise() {
    let pts = [(0, 0), (1, 1), (2, 2), (5, 5)];
    let b = objects_from_rgba(&img(6, 6, &pts), 6, 6, WHITE, 0, 0, 2, 0);
    assert_eq!(
        b,
        vec![ColorObject {
            x: 0,
            y: 0,
            w: 3,
            h: 3,
            count: 3
        }]
    );
}

#[test]
fn u_shape_is_one_object() {
    let pts = [
        (0, 0),
        (4, 0),
        (0, 1),
        (4, 1),
        (0, 2),
        (1, 2),
        (2, 2),
        (3, 2),
        (4, 2),
    ];
    let b = objects_from_rgba(&img(5, 3, &pts), 5, 3, WHITE, 0, 0, 1, 0);
    assert_eq!(
        b,
        vec![ColorObject {
            x: 0,
            y: 0,
            w: 5,
            h: 3,
            count: 9
        }]
    );
}

#[test]
fn many_runs_in_a_row_match_only_neighbours() {
    let pts: Vec<_> = (0..20).step_by(2).flat_map(|x| [(x, 0), (x, 1)]).collect();
    let b = objects_from_rgba(&img(20, 2, &pts), 20, 2, WHITE, 0, 0, 1, 0);
    assert_eq!(b.len(), 10);
    assert!(b.iter().all(|o| o.w == 1 && o.h == 2 && o.count == 2));
}

#[test]
fn keeps_the_biggest_when_truncating() {
    let pts: Vec<_> = (0..6)
        .map(|y| (1, y))
        .chain((0..2).map(|y| (5, y)))
        .chain((0..4).map(|y| (9, y)))
        .collect();
    let b = objects_from_rgba(&img(11, 8, &pts), 11, 8, WHITE, 0, 0, 1, 2);
    assert_eq!(b.iter().map(|o| o.x).collect::<Vec<_>>(), vec![1, 9]);
}

#[test]
fn tolerance_is_sum_of_channel_differences() {
    let mut v = img(3, 1, &[]);
    v[0] = 10;
    v[4] = 30;
    let b = objects_from_rgba(&v, 3, 1, [0, 0, 0], 10, 0, 1, 0);
    assert_eq!(b.iter().map(|o| o.x).collect::<Vec<_>>(), vec![0, 2]);
}

#[test]
fn bad_input_returns_nothing() {
    assert!(objects_from_rgba(&[], 0, 0, WHITE, 0, 0, 1, 0).is_empty());
    assert!(objects_from_rgba(&[0; 8], 3, 1, WHITE, 0, 0, 1, 0).is_empty());
}
