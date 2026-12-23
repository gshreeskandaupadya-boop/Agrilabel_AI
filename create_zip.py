import zipfile, os

root = r"C:\Users\ADMIN\OneDrive\Documents\GSSU\Projects\5th_sem_AI_project\AgriLabel_AI"
zip_path = os.path.join(root, "AgriLabel_AI_Complete_Project.zip")

exclude_dirs = {'.venv', '__pycache__', '.pytest_cache', 'outputs/temp_', 'dataset/private_photos', 'build', 'dist'}
exclude_ext = {'.pyc', '.pyo', '.db', '.sqlite', '.sqlite3', '.env', '.key', '*.pem'}
exclude_patterns = {'.*', 'Thumbs.db'}

file_count = 0
with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in exclude_dirs and not d.startswith('.')]
        
        for fname in filenames:
            if any(fname.endswith(ext) for ext in exclude_ext):
                continue
            if any(fname.startswith(pattern.replace('*', '')) for pattern in exclude_patterns if '*' in pattern):
                continue
            if fname.startswith('.'):
                continue
            
            fpath = os.path.join(dirpath, fname)
            relpath = os.path.relpath(fpath, root)
            try:
                zf.write(fpath, relpath)
                file_count += 1
            except Exception as e:
                print(f"  Skipped {relpath}: {e}")

print(f"ZIP created: {zip_path}")
print(f"Files included: {file_count}")

# Verify integrity
with zipfile.ZipFile(zip_path, 'r') as zf:
    names = zf.namelist()
    print(f"Files in ZIP: {len(names)}")
    try:
        zf.testzip()
        print("ZIP integrity: OK")
    except:
        print("ZIP integrity: FAILED")