import subprocess, sys
venv_python = r"C:\Users\ADMIN\OneDrive\Documents\GSSU\Projects\5th_sem_AI_project\AgriLabel_AI\.venv\Scripts\python.exe"
result = subprocess.run(
    [venv_python, "-m", "pytest", "tests/", "-v", "--tb=short"],
    cwd=r"C:\Users\ADMIN\OneDrive\Documents\GSSU\Projects\5th_sem_AI_project\AgriLabel_AI",
    capture_output=True, text=True
)
print("STDOUT:")
print(result.stdout)
print("\nSTDERR:")
print(result.stderr)
print(f"\nReturn code: {result.returncode}")