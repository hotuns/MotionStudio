// 喷喷手感 · 超级稳定  |  腰射和走路用，开镜层可单独取消勾选。
// 接入「内置滤波之前」，屏幕角速度为 °/s，时间为秒。
// hold_deg   起步转角。越大越稳，小幅修正也越难起步。
// vertical   纵向起步转角倍率。设为 1 时两个方向的门槛相同。
// free_dps   快速转动完全放行的速度。越小越容易快速转身。
// rebound_deg   快速转动后额外容纳的反向转角。设为 0 关闭额外抑制。

fn ease(t) {
    if t <= 0.0 { return 0.0; }
    if t >= 1.0 { return 1.0; }
    t * t * (3.0 - 2.0 * t)
}

fn axis(v, prior, radius, dt, fast, extra, direct) {
    // 每轴记住最近一小段有符号的转角。来回晃动会互相抵消。
    // 接近静止时更快回中，避免沿用上一次转身的方向。
    let speed = abs(v);
    let tau = 0.022 + 0.098 * ease(speed / (18.0 * radius));
    let half = exp(-0.5 * dt / tau);
    let carry = prior * half * half;
    let step = v * tau * (1.0 - half);
    let mid = prior * half + step;
    let next = carry + step * (1.0 + half);

    // 快转可以留下额外转角。减速时保留其自然衰减，反向则直接消耗它。
    let cap = 1.6 * radius + extra * ease((speed / fast - 1.0) * 0.5);
    let bound = max(cap, abs(carry));
    next = min(bound, max(-bound, next));

    // 用区间中点估计本次增益。只缩放当前输入，不补发历史位移。
    let along = if v < 0.0 { -mid } else { mid };
    let open = ease((along / radius - 1.0) / 0.6);
    [next, v * (direct + (1.0 - direct) * open)]
}

fn process(sample, params) {
    let x = sample.x;
    let y = sample.y;
    let dt = sample.dt;
    if sample.stage != "before_builtin" || dt <= 0.0 {
        return [x, y, sample.z];
    }
    if !this.contains("x") {
        this.x = 0.0;
        this.y = 0.0;
        this.hold = min(0.30, max(0.02, params.hold_deg ?? 0.10));
        this.pitch = this.hold * min(2.0, max(1.0, params.vertical ?? 1.50));
        this.fast = min(60.0, max(12.0, params.free_dps ?? 32.0));
        this.extra = min(0.8, max(0.0, params.rebound_deg ?? 0.32));
    }

    // 快速转动按合速度放行，保留斜向转身的原始方向。
    let direct = ease(2.0 * sqrt(x*x + y*y) / this.fast - 1.0);
    let h = axis(x, this.x, this.hold, dt, this.fast, this.extra, direct);
    let v = axis(y, this.y, this.pitch, dt, this.fast, this.extra, direct);
    this.x = h[0];
    this.y = v[0];
    [h[1], v[1], sample.z]
}
