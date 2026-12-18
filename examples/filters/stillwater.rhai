// 止澜 · Motion Studio / 内置滤波之前，输入为屏幕角速度（°/s）。
// steady 低速防抖强度，fine_dps 防抖淡出的速度上限。
// rebound 急停回弹抑制，return_deg 允许压制的最大逆向转角（手柄度数）。
fn ease(t) {
    if t <= 0.0 { return 0.0; }
    if t >= 1.0 { return 1.0; }
    t * t * (3.0 - 2.0 * t)
}

fn process(sample, params) {
    let x = sample.x;
    let y = sample.y;
    let dt = sample.dt;
    if sample.stage != "before_builtin" || dt <= 0.0 {
        return [x, y, sample.z];
    }
    if !this.contains("path") {
        this.steady = min(1.0, max(0.0, params.steady ?? 0.92));
        this.fine = min(15.0, max(1.0, params.fine_dps ?? 6.0));
        this.rebound = min(1.0, max(0.0, params.rebound ?? 0.90));
        this.limit = min(0.8, max(0.0, params.return_deg ?? 0.50));
        this.path = 0.0;
        this.dx = 0.0;
        this.dy = 0.0;
        this.disorder = 0.0;
        this.rx = 0.0;
        this.ry = 0.0;
    }

    // Compare the recent displacement along the live direction with the
    // distance travelled. Cap the votes so one flick cannot dominate a nudge.
    let halfStep = exp(-dt / 0.016);
    let keep = halfStep * halfStep;
    let speed = sqrt(x*x + y*y);
    let vote = min(speed, 0.5);
    let denom = max(speed, 0.000001);
    let ux = x / denom;
    let uy = y / denom;
    let gain = 1.0;
    // Evaluate at the interval midpoint to avoid giving a low-rate sample
    // disproportionate influence over its own gain.
    let mid = (1.0 - halfStep) * vote;
    let path = halfStep * this.path + mid;
    let forward = 1.0;
    if speed < this.fine && path > 0.000001 && speed > 0.000001 {
        forward = (halfStep * (ux * this.dx + uy * this.dy) + mid) / path;
    }
    // A single reversal produces a short disagreement. Repeated opposing
    // strokes accumulate evidence even between the changes of direction.
    let recent = exp(-dt / 0.095);
    this.disorder = min(0.23, recent * this.disorder + (1.0 - recent) * (1.0 - forward));
    if speed < this.fine {
        let repeated = ease((this.disorder - 0.15) / 0.08);
        let unsteady = 1.0 - ease((forward - 0.15) / 0.80);
        gain -= this.steady * ease(1.0 - speed / this.fine) * max(unsteady, repeated);
    }
    let w = (1.0 - keep) * vote;
    this.path = keep * this.path + w;
    this.dx = keep * this.dx + w * ux;
    this.dy = keep * this.dy + w * uy;

    // A fast sweep leaves a bounded vector measured in degrees. A return
    // spends it in proportion to reverse travel, even for fast corrections.
    // Decay on both sides of the sample approximates continuous dissipation.
    let half = exp(-dt / 0.088);
    let rx = this.rx * half;
    let ry = this.ry * half;
    let left = sqrt(rx*rx + ry*ry);
    let reverse = -(ux*rx + uy*ry);
    if reverse > 0.000001 {
        let alignment = reverse / left;
        let travel = speed * alignment * dt;
        let spent = min(travel, left);
        let remaining = 1.0 - spent / left;
        rx *= remaining;
        ry *= remaining;
        // Fade near the end of the allowance. Always pass a brisk change
        // of direction, or a movement perpendicular to the previous sweep.
        let taper = ease((left - 0.5 * spent) / 0.10);
        let weight = alignment * alignment * ease((30.0 - speed) / 20.0) * ease(speed / this.fine);
        gain *= 1.0 - this.rebound * weight * taper * (spent / travel);
    }
    let add = this.limit * (1.0 - half*half) * ease((speed - 32.0) / 64.0);
    this.rx = rx * half + ux * add;
    this.ry = ry * half + uy * add;

    // One scalar keeps the current direction. Zero in always gives zero out.
    gain = min(1.0, max(0.0, gain));
    [x * gain, y * gain, sample.z]
}
