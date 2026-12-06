#!/usr/bin/env python3
"""Export a binarized PyTorch MLP to Cerebr's cerebr-bnn/1 JSON, ready for `cerebr bnn model.json`.

Training-time convention (the usual BNN recipe):
  * inputs are bits x in {0,1}, fed to the network as a = 2x - 1 in {-1,+1};
  * every nn.Linear uses sign-binarized weights (sign(w), or ternary with --ternary EPS: |w| < EPS -> 0);
  * an optional nn.BatchNorm1d follows each Linear;
  * the activation is sign(y) with sign(0) = +1 (y >= 0 fires), including the last layer.

Folding, per neuron (all exact, integer arithmetic at the end):
  BatchNorm: y = g*(z - mu)/sqrt(var + eps) + beta >= 0  <=>  s*z >= s*T,  s = sign(g), T = mu - beta*sqrt(var+eps)/g
  Linear:    z = W a + b                                <=>  (s*W) a >= s*(T - b) = t   ->  W' a >= ceil(t)
  {0,1}:     a = 2x - 1, W' a = 2 W' x - sum(W')          ->  W' x >= ceil((ceil(t) + sum(W')) / 2)
Cerebr then evaluates y_j = [ sum_i W'[j][i] * x_i >= threshold_j ] with x in {0,1}.

Usage:
  python3 sdk/tools/export_bnn.py --selftest                 # folding check, no torch needed
  python3 sdk/tools/export_bnn.py --demo out.json            # train a tiny XOR-like BNN (needs torch)
  from export_bnn import export_model; export_model(model, n_inputs, "model.json")
"""

import argparse
import json
import math
import random
import sys

FORMAT = "cerebr-bnn/1"


def _sign(v, eps=0.0):
    if eps > 0 and abs(v) < eps:
        return 0
    return 1 if v >= 0 else -1


def fold_neuron(w_bin, bias=0.0, bn=None):
    """Fold one neuron to ({-1,0,1} weights over {0,1} inputs, integer threshold).

    w_bin: list of -1/0/1 (already binarized). bias: Linear bias. bn: None or dict
    with gamma, beta, mean, var, eps. Returns (weights, threshold).
    """
    s, T = 1, 0.0
    if bn is not None:
        g = bn["gamma"]
        if g == 0:
            # Constant output sign(beta): no synapses, always (or never) fires.
            n = len(w_bin)
            return [0] * n, (0 if bn["beta"] >= 0 else 1)
        s = 1 if g > 0 else -1
        T = bn["mean"] - bn["beta"] * math.sqrt(bn["var"] + bn["eps"]) / g
    w = [s * x for x in w_bin]
    t = s * (T - bias)
    k = math.ceil(t - 1e-9)  # integer sum over +-1 activations must reach k
    threshold = math.ceil((k + sum(w)) / 2)
    return w, int(threshold)


def forward_pm1(layers_raw, bits):
    """Reference forward in the training convention (a = 2x-1, sign activations)."""
    a = [2 * b - 1 for b in bits]
    out = []
    for layer in layers_raw:
        out = []
        for j, w in enumerate(layer["w"]):
            z = sum(wi * ai for wi, ai in zip(w, a)) + layer["b"][j]
            bn = layer["bn"][j] if layer.get("bn") else None
            y = z if bn is None else bn["gamma"] * (z - bn["mean"]) / math.sqrt(bn["var"] + bn["eps"]) + bn["beta"]
            out.append(1 if y >= 0 else 0)
        a = [2 * o - 1 for o in out]
    return out


def forward_cerebr(model, bits):
    x = list(bits)
    for layer in model["layers"]:
        x = [1 if sum(wi * xi for wi, xi in zip(w, x)) >= t else 0 for w, t in zip(layer["weights"], layer["thresholds"])]
    return x


def fold_layers(layers_raw, n_inputs, name=None):
    layers = []
    for layer in layers_raw:
        ws, ts = [], []
        for j, w in enumerate(layer["w"]):
            bn = layer["bn"][j] if layer.get("bn") else None
            fw, ft = fold_neuron(w, layer["b"][j], bn)
            ws.append(fw)
            ts.append(ft)
        layers.append({"weights": ws, "thresholds": ts})
    model = {"format": FORMAT, "inputs": n_inputs, "layers": layers}
    if name:
        model["name"] = name
    return model


def extract_torch(model, ternary_eps=0.0):
    """Walk an nn.Sequential (Linear [BatchNorm1d] activation ...) into raw layers."""
    import torch.nn as nn  # torch is only needed here

    raw = []
    mods = list(model.modules())[1:] if not isinstance(model, list) else model
    for m in mods:
        if isinstance(m, nn.Linear):
            W = m.weight.detach().cpu().tolist()
            b = m.bias.detach().cpu().tolist() if m.bias is not None else [0.0] * len(W)
            raw.append({"w": [[_sign(v, ternary_eps) for v in row] for row in W], "b": b, "bn": None})
        elif isinstance(m, nn.BatchNorm1d):
            if not raw:
                raise ValueError("BatchNorm1d before any Linear")
            g = m.weight.detach().cpu().tolist() if m.weight is not None else [1.0] * m.num_features
            be = m.bias.detach().cpu().tolist() if m.bias is not None else [0.0] * m.num_features
            mu = m.running_mean.detach().cpu().tolist()
            var = m.running_var.detach().cpu().tolist()
            raw[-1]["bn"] = [{"gamma": g[i], "beta": be[i], "mean": mu[i], "var": var[i], "eps": m.eps} for i in range(m.num_features)]
    if not raw:
        raise ValueError("no nn.Linear layers found")
    return raw


def export_model(model, n_inputs, path, name=None, ternary_eps=0.0):
    raw = extract_torch(model, ternary_eps)
    out = fold_layers(raw, n_inputs, name)
    with open(path, "w") as f:
        json.dump(out, f, indent=2)
    return out


def selftest(trials=300, seed=7):
    rng = random.Random(seed)
    for _ in range(trials):
        n = rng.randint(1, 6)
        widths = [n] + [rng.randint(1, 4) for _ in range(rng.randint(1, 3))]
        raw = []
        for li in range(1, len(widths)):
            k, m = widths[li - 1], widths[li]
            layer = {
                "w": [[rng.choice([-1, 0, 1]) for _ in range(k)] for _ in range(m)],
                "b": [rng.uniform(-3, 3) for _ in range(m)],
                "bn": None,
            }
            if rng.random() < 0.6:
                layer["bn"] = [{"gamma": rng.choice([-1, 1]) * rng.uniform(0.1, 2) if rng.random() > 0.05 else 0.0,
                                "beta": rng.uniform(-2, 2), "mean": rng.uniform(-2, 2), "var": rng.uniform(0.1, 3), "eps": 1e-5}
                               for _ in range(m)]
            raw.append(layer)
        model = fold_layers(raw, n)
        for v in range(1 << n):
            bits = [(v >> i) & 1 for i in range(n)]
            a, b = forward_pm1(raw, bits), forward_cerebr(model, bits)
            if a != b:
                print("MISMATCH", json.dumps(raw), bits, a, b, file=sys.stderr)
                return False
    print(f"selftest ok: {trials} random networks, every input checked")
    return True


def demo(path):
    import torch
    import torch.nn as nn

    class SignSTE(torch.autograd.Function):
        @staticmethod
        def forward(ctx, x):
            ctx.save_for_backward(x)
            return torch.where(x >= 0, torch.ones_like(x), -torch.ones_like(x))

        @staticmethod
        def backward(ctx, g):
            (x,) = ctx.saved_tensors
            return g * (x.abs() <= 1).float()

    class BinLinear(nn.Linear):
        def forward(self, x):
            return nn.functional.linear(x, SignSTE.apply(self.weight), self.bias)

    class Sign(nn.Module):
        def forward(self, x):
            return SignSTE.apply(x)

    n = 4
    # Target: (x0 XOR x1) OR (x2 AND x3)
    X = torch.tensor([[(v >> i) & 1 for i in range(n)] for v in range(1 << n)], dtype=torch.float32)
    Y = ((X[:, 0] != X[:, 1]) | ((X[:, 2] == 1) & (X[:, 3] == 1))).float()
    net = nn.Sequential(BinLinear(n, 6), nn.BatchNorm1d(6), Sign(), BinLinear(6, 1), nn.BatchNorm1d(1))
    opt = torch.optim.Adam(net.parameters(), lr=0.05)
    for _ in range(600):
        opt.zero_grad()
        out = net(2 * X - 1).squeeze(1)
        loss = nn.functional.binary_cross_entropy_with_logits(out, Y)
        loss.backward()
        opt.step()
    net.eval()
    model = export_model(list(net), n, path, name="xor-or-and")
    acc = sum(forward_cerebr(model, [int(b) for b in row])[0] == int(y) for row, y in zip(X.tolist(), Y.tolist())) / len(Y)
    print(f"wrote {path}; exported accuracy {acc:.2%}")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--selftest", action="store_true", help="check the folding against the +-1 forward pass")
    p.add_argument("--demo", metavar="OUT", help="train a tiny BNN with torch and export it")
    a = p.parse_args()
    if a.selftest:
        sys.exit(0 if selftest() else 1)
    if a.demo:
        demo(a.demo)
        return
    p.print_help()


if __name__ == "__main__":
    main()
