param([string]$Out, [string]$Voice = 'Microsoft Zira Desktop', [int]$Rate = 1)
Add-Type -AssemblyName System.Speech
$lines = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'lines.json') | ConvertFrom-Json
New-Item -ItemType Directory -Force $Out | Out-Null
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.SelectVoice($Voice); $s.Rate = $Rate
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
function Say($name, $text) { $s.SetOutputToWaveFile((Join-Path $Out "$name.wav"), $fmt); $s.Speak($text); $s.SetOutputToNull() }
foreach ($p in $lines.PSObject.Properties) {
  if ($p.Value -like '*{n}*') { foreach ($n in 6..30) { Say "$($p.Name)-$n" ($p.Value -replace '\{n\}', $n) } }
  else { Say $p.Name $p.Value }
}
