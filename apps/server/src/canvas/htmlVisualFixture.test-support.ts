// The live provider checks and the offline browser check use the same
// self-contained page. No provider output is executed outside a preview.
export const budgetVisualHtml =
  '<button id="add">Add 15</button><output id="total">60</output>' +
  '<script>document.getElementById("add").onclick=()=>document.getElementById("total").textContent="75"</script>';
