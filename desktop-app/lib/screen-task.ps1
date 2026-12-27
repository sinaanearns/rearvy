using namespace System.Windows.Automation
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$plan = [Console]::ReadLine() | ConvertFrom-Json
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Find-TaskWindow($app) {
    $list = [AutomationElement]::RootElement.FindAll([TreeScope]::Children, [Condition]::TrueCondition)
    $found = @()
    foreach ($item in $list) {
        try {
            $info = $item.Current
            if ($info.IsOffscreen -or $info.IsPassword) { continue }
            $proc = Get-Process -Id $info.ProcessId -ErrorAction SilentlyContinue
            if ($info.Name -eq $app -or $proc.ProcessName -eq $app) { $found += $item }
        } catch [System.Windows.Automation.ElementNotAvailableException] { continue }
    }
    if ($found.Count -gt 1) { throw 'Ambiguous window' }
    if ($found.Count -eq 1) { return $found[0] }
}

$walker = [TreeWalker]::ControlViewWalker
$cache = [CacheRequest]::new()
foreach ($property in @('NameProperty','IsOffscreenProperty','IsPasswordProperty','ControlTypeProperty','IsEnabledProperty')) {
    $cache.Add([AutomationElement]::$property)
}
for ($index = 0; $index -lt $plan.Count; $index++) {
    $step = $plan[$index]
    $last = $null
    $changes = 0
    while ($true) {
        $window = Find-TaskWindow $step.app
        $count = -1
        $state = ''
        if ($null -ne $window) {
            $queue = [Collections.Generic.Queue[object]]::new()
            $queue.Enqueue($window.GetUpdatedCache($cache))
            $labels = [Collections.Generic.List[string]]::new()
            $targets = @()
            $visited = 0
            while ($queue.Count -gt 0) {
                if (++$visited -gt 600) { throw 'Tree too large' }
                $element = $queue.Dequeue()
                $info = $element.Cached
                if ($info.IsOffscreen -or $info.IsPassword -or $info.ControlType -eq [ControlType]::Edit) { continue }
                $name = $info.Name.Trim()
                if ($name -and $name.Length -le 120) {
                    $labels.Add($name)
                    if ($name -eq $step.label) { $targets += $element }
                }
                $child = $walker.GetFirstChild($element, $cache)
                while ($null -ne $child) {
                    if ($visited + $queue.Count -ge 600) { throw 'Tree too large' }
                    $queue.Enqueue($child)
                    $child = $walker.GetNextSibling($child, $cache)
                }
            }
            $count = $labels.Count
            foreach ($hint in @('error','failed','offline','loading','ready','completed','done')) {
                if ($labels -contains $hint) { $state = $hint; break }
            }
            # Windows PowerShell uses .NET Framework, where NUL can end a string hash early.
            $hash = ($labels -join [char]31).GetHashCode()
            if ($null -ne $last -and $last -ne $hash) { $changes++ }
            $last = $hash
            if ($targets.Count -gt 0 -and $step.op -eq 'wait') { break }
            if ($targets.Count -gt 0 -and $step.op -eq 'click') {
                if ($targets.Count -ne 1) { throw 'Ambiguous target' }
                $target = $targets[0]
                $current = $target.Current
                if (!$current.IsEnabled -or $current.IsPassword -or $current.IsOffscreen -or
                    $current.Name.Trim() -ne $step.label -or $current.ControlType -ne [ControlType]::Button -or
                    $current.ProcessId -ne $window.Current.ProcessId -or
                    ![Automation]::Compare($window, (Find-TaskWindow $step.app))) { throw 'Stale or unsupported target' }
                $target.GetCurrentPattern([InvokePattern]::Pattern).Invoke()
                break
            }
        }
        [Console]::WriteLine((@{step=$index; count=$count; changes=$changes; state=$state} | ConvertTo-Json -Compress))
        Start-Sleep -Milliseconds 1200
    }
    if ($index + 1 -lt $plan.Count) { Start-Sleep -Milliseconds 450 }
}
[Console]::WriteLine('{"done":true}')
