param([string]$Title)
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.Text = $Title
$button = New-Object System.Windows.Forms.Button
$button.Text = "Home"
$button.Add_Click({
    $button.Text = "Next"
    [Console]::WriteLine("clicked")
})
$form.Controls.Add($button)
$state = New-Object System.Windows.Forms.Label
$state.Top = 40
$state.Text = "Loading"
$form.Controls.Add($state)
$counter = New-Object System.Windows.Forms.Label
$counter.Top = 75
$counter.Text = "0"
$form.Controls.Add($counter)
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 1800
$timer.Add_Tick({
    $counter.Text = ([int]$counter.Text + 1).ToString()
    if ($state.Text -eq "Loading") { $state.Text = "Ready" } else { $state.Text = "Loading" }
})
$timer.Start()
$form.Add_Shown({
    # A hidden console can pass its initial show state to the first form.
    $form.Hide()
    $form.Show()
    [Console]::WriteLine("ready")
})
[System.Windows.Forms.Application]::Run($form)
