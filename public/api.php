<?php

header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

// Load .env file
$envFile = __DIR__ . '/../.env';
if (file_exists($envFile)) {
    $lines = file($envFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    foreach ($lines as $line) {
        if (str_starts_with(trim($line), '#')) continue;
        if (str_contains($line, '=')) {
            [$key, $value] = explode('=', $line, 2);
            $_ENV[trim($key)] = trim($value);
        }
    }
}

$apiKey = $_ENV['GEMINI_API_KEY'] ?? getenv('GEMINI_API_KEY') ?: '';

if (empty($apiKey)) {
    http_response_code(500);
    echo json_encode(['error' => 'GEMINI_API_KEY is not configured. Create a .env file with your key. Get one free at https://aistudio.google.com/apikey']);
    exit;
}

$input = json_decode(file_get_contents('php://input'), true);
$action = $input['action'] ?? '';

if ($action === 'generate') {
    $topic = trim($input['topic'] ?? 'Pán prstenů / Lord of the Rings');
    $difficulty = $input['difficulty'] ?? 'střední';
    $history = $input['history'] ?? [];

    $historyContext = '';
    if (!empty($history)) {
        $historyContext = "Tyto otázky už byly položeny, NEOPAKUJ je:\n";
        foreach (array_slice($history, -10) as $q) {
            $historyContext .= "- {$q}\n";
        }
    }

    $prompt = <<<PROMPT
Jsi quizmaster pro fanoušky Pána prstenů a díla J.R.R. Tolkiena.

Vygeneruj jednu kvízovou otázku na téma: "{$topic}"
Obtížnost: {$difficulty}

{$historyContext}

Odpověz POUZE validním JSON objektem v tomto formátu (žádný další text):
{
  "question": "Text otázky",
  "answers": ["Odpověď A", "Odpověď B", "Odpověď C", "Odpověď D"],
  "correct": 0,
  "hint": "Krátká nápověda bez prozrazení odpovědi"
}

Pravidla:
- "correct" je index správné odpovědi (0-3)
- Odpovědi by měly být věrohodné, ne zjevně špatné
- Otázka by měla být zajímavá a poučná
- Pokud je téma specifické, zaměř se na něj
- Nápověda by měla pomoci, ale neprozradit odpověď
PROMPT;

    $response = callGemini($apiKey, $prompt);
    if (isset($response['error'])) {
        http_response_code(500);
        echo json_encode($response);
        exit;
    }

    $text = extractGeminiText($response);
    if (preg_match('/\{[\s\S]*\}/', $text, $matches)) {
        $quiz = json_decode($matches[0], true);
        if ($quiz && isset($quiz['question'], $quiz['answers'], $quiz['correct'])) {
            echo json_encode($quiz);
            exit;
        }
    }

    http_response_code(500);
    echo json_encode(['error' => 'Failed to parse quiz question', 'raw' => $text]);

} elseif ($action === 'explain') {
    $question = $input['question'] ?? '';
    $answers = $input['answers'] ?? [];
    $correct = $input['correct'] ?? 0;
    $selected = $input['selected'] ?? 0;
    $topic = $input['topic'] ?? '';

    $isCorrect = $correct === $selected;
    $status = $isCorrect ? 'Uživatel odpověděl SPRÁVNĚ' : 'Uživatel odpověděl ŠPATNĚ';

    $prompt = <<<PROMPT
Jsi laskavý učitel znalostí o Pánu prstenů a díle J.R.R. Tolkiena.

Otázka: {$question}
Možnosti: A) {$answers[0]}, B) {$answers[1]}, C) {$answers[2]}, D) {$answers[3]}
Správná odpověď: {$answers[$correct]}
Uživatel zvolil: {$answers[$selected]}
{$status}

Napiš krátké (2-4 věty) vysvětlení, proč je správná odpověď správná. Přidej zajímavost nebo kontext z Tolkienova díla. Pokud uživatel odpověděl špatně, buď povzbudivý.

Odpověz POUZE validním JSON:
{
  "explanation": "Tvoje vysvětlení zde",
  "fun_fact": "Zajímavost navíc (volitelné, 1 věta)"
}
PROMPT;

    $response = callGemini($apiKey, $prompt);
    if (isset($response['error'])) {
        http_response_code(500);
        echo json_encode($response);
        exit;
    }

    $text = extractGeminiText($response);
    if (preg_match('/\{[\s\S]*\}/', $text, $matches)) {
        $data = json_decode($matches[0], true);
        if ($data) {
            echo json_encode($data);
            exit;
        }
    }

    echo json_encode(['explanation' => $text, 'fun_fact' => '']);

} else {
    http_response_code(400);
    echo json_encode(['error' => 'Unknown action. Use "generate" or "explain".']);
}

function callGemini(string $apiKey, string $prompt): array
{
    $url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=' . urlencode($apiKey);

    $payload = json_encode([
        'contents' => [
            [
                'parts' => [
                    ['text' => $prompt]
                ]
            ]
        ],
        'generationConfig' => [
            'temperature' => 0.8,
            'maxOutputTokens' => 1024,
        ]
    ]);

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $payload,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
        ],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
    ]);

    $result = curl_exec($ch);
    $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $error = curl_error($ch);
    curl_close($ch);

    if ($error) {
        return ['error' => "Curl error: {$error}"];
    }

    if ($httpCode !== 200) {
        $decoded = json_decode($result, true);
        $msg = $decoded['error']['message'] ?? "HTTP {$httpCode}";
        return ['error' => "Gemini API error: {$msg}"];
    }

    return json_decode($result, true) ?: ['error' => 'Invalid API response'];
}

function extractGeminiText(array $response): string
{
    return $response['candidates'][0]['content']['parts'][0]['text'] ?? '';
}
