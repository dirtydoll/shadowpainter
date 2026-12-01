importScripts("shadow-model.js");

let source = null;
self.onmessage = ({ data }) => {
  if ("source" in data) {
    source = data.source;
    return;
  }
  if ("placement" in data) {
    self.postMessage({ placement: data.placement, result: ShadowModel.suggestPlacement(data.settings, source) });
    return;
  }
  const model = ShadowModel.build(data.settings, source);
  self.postMessage({ id: data.id, model }, model.masks.map(mask => mask.buffer));
};
