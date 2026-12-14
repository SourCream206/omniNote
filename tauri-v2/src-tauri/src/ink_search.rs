use serde::Serialize;

type Stroke = Vec<[f32; 2]>;

#[derive(Serialize)]
pub(super) struct InkLine {
    text: String,
    bounds: InkBounds,
    #[serde(rename = "strokeIndices")]
    stroke_indices: Vec<usize>,
}

#[derive(Serialize)]
struct InkBounds {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}

#[tauri::command]
pub(super) async fn recognize_ink(strokes: Vec<Stroke>) -> Result<Vec<InkLine>, String> {
    #[cfg(windows)]
    {
        if strokes.iter().map(Vec::len).sum::<usize>() > 250_000 {
            return Err("This page contains too much ink to search at once.".to_owned());
        }
        tauri::async_runtime::spawn_blocking(move || recognize(&strokes))
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = strokes;
        Err("Handwriting search is available on Windows.".to_owned())
    }
}

#[cfg(windows)]
fn recognize(strokes: &[Stroke]) -> Result<Vec<InkLine>, String> {
    use windows::{
        core::Interface,
        Foundation::Point,
        UI::Input::Inking::{
            Analysis::{InkAnalysisLine, InkAnalysisNodeKind, InkAnalysisStrokeKind, InkAnalyzer},
            InkStrokeBuilder,
        },
    };
    use windows_collections::IIterable;

    let mut origin = [f32::INFINITY; 2];
    for &[x, y] in strokes.iter().flatten() {
        if !x.is_finite() || !y.is_finite() {
            return Err("Ink contains invalid coordinates.".to_owned());
        }
        origin[0] = origin[0].min(x);
        origin[1] = origin[1].min(y);
    }
    if !origin[0].is_finite() {
        return Ok(Vec::new());
    }

    let analyze = || -> windows::core::Result<Vec<InkLine>> {
        let _apartment = crate::windows_runtime::Mta::initialize()?;
        let analyzer = InkAnalyzer::new()?;
        let builder = InkStrokeBuilder::new()?;

        let mut indices = std::collections::HashMap::new();
        for (index, stroke) in strokes.iter().enumerate().filter(|(_, stroke)| !stroke.is_empty()) {
            let points: Vec<_> = stroke
                .iter()
                .map(|&[x, y]| Point {
                    X: x - origin[0],
                    Y: y - origin[1],
                })
                .collect();
            let stroke = builder.CreateStroke(&IIterable::<Point>::from(points))?;
            analyzer.AddDataForStroke(&stroke)?;
            let id = stroke.Id()?;
            indices.insert(id, index);
            analyzer.SetStrokeDataKind(id, InkAnalysisStrokeKind::Writing)?;
        }

        analyzer.AnalyzeAsync()?.join()?;
        let mut lines = Vec::new();
        for node in analyzer
            .AnalysisRoot()?
            .FindNodes(InkAnalysisNodeKind::Line)?
        {
            let line = node.cast::<InkAnalysisLine>()?;
            let text = line.RecognizedText()?.to_string();
            if text.trim().is_empty() {
                continue;
            }
            let rect = line.BoundingRect()?;
            let stroke_indices = line.GetStrokeIds()?.into_iter()
                .filter_map(|id| indices.get(&id).copied()).collect();
            lines.push(InkLine {
                stroke_indices,
                text,
                bounds: InkBounds {
                    x: rect.X + origin[0],
                    y: rect.Y + origin[1],
                    width: rect.Width,
                    height: rect.Height,
                },
            });
        }
        Ok(lines)
    };
    analyze().map_err(|error| format!("Windows handwriting recognition failed: {error}"))
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires Windows handwriting language support"]
    fn recognizes_a_handwritten_line_from_canvas_strokes() {
        let strokes = vec![
            vec![[-120., 30.], [-120., 60.]],
            vec![[-103., 30.], [-103., 60.]],
            vec![[-120., 45.], [-103., 45.]],
            vec![[-96., 30.], [-96., 60.]],
            vec![[-96., 30.], [-79., 30.]],
            vec![[-96., 45.], [-81., 45.]],
            vec![[-96., 60.], [-79., 60.]],
            vec![[-72., 30.], [-72., 60.], [-55., 60.]],
            vec![[-48., 30.], [-48., 60.], [-31., 60.]],
            vec![
                [-15., 30.],
                [-22., 33.],
                [-25., 43.],
                [-24., 53.],
                [-19., 59.],
                [-11., 60.],
                [-5., 56.],
                [-2., 47.],
                [-3., 37.],
                [-7., 31.],
                [-15., 30.],
            ],
            vec![[40., 90.]],
        ];
        let lines = recognize(&strokes).expect("Windows ink recognition should run");
        assert!(
            lines
                .iter()
                .any(|line| line.text.to_lowercase().contains("hello") && line.bounds.x < 0.0 && (0..10).all(|i| line.stroke_indices.contains(&i))
                    && line.stroke_indices.iter().all(|&i| i < strokes.len())),
            "expected HELLO at its original canvas position, got {:?}",
            lines
                .iter()
                .map(|line| (&line.text, &line.stroke_indices))
                .collect::<Vec<_>>()
        );
    }
}
