self.onmessage = ({ data }) => {
  if (data?.type === 'invoke' && data.command === 'omninote.spotify.open') {
    self.postMessage({ type: 'spotify.open', requestId: data.requestId });
  }
};
