param([Parameter(Mandatory=$true)][string] $Destination)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$speech = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
  $format=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(
    48000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
  $speech.SetOutputToWaveFile($Destination, $format)
  $speech.Rate = -2
  $speech.Speak('Today we are testing voice input. We can see the words while we are speaking. This sentence should stay in the text box.')
} finally {
  $speech.Dispose()
}
