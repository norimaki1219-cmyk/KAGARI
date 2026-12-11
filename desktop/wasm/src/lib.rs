// Known phase wins over workflow-state fallback; matches the desktop phase list.
#[no_mangle]
pub extern "C" fn visible_in_phase(
    phase: i32,
    named: i32,
    linked_mask: u32,
    status: u32,
    improvement: u32,
) -> u32 {
    let visible = match phase {
        1 => status != 3 && (named < 0 || named == 1),
        0 | 2 | 3 if named >= 0 => named == phase,
        0 | 2 | 3 => {
            linked_mask & (1 << phase) != 0
                || (phase == 2 && status >= 2)
                || (phase == 3 && improvement != 0)
        }
        _ => true,
    };
    visible as u32
}
